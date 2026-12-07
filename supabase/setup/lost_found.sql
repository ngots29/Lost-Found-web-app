-- Lost-and-found, handover, and photo workflows

-- Remove booth assignments and retain item handover without a booth check.
drop function confirm_collection(uuid, smallint);
drop function handover_list();

create or replace function decide_claim(p_claim uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype;
begin
  select * into c from claims where id = p_claim for update;
  if not found then raise exception 'Claim not found'; end if;
  select * into it from items where id = c.item_id;
  if it.created_by is distinct from auth.uid() and my_role() is distinct from 'admin'::user_role then raise exception 'Not allowed'; end if;
  if c.status <> 'pending' then raise exception 'This claim was already decided'; end if;
  if p_approve then
    if exists (select 1 from claims where item_id = c.item_id and status = 'approved') then raise exception 'Another claim is already approved for this item'; end if;
    update claims set status = 'approved', decision_note = nullif(trim(coalesce(p_note,'')),'') where id = p_claim;
    perform push_note(c.claimant_id, 'claim_approved', 'Your claim on "' || it.title || '" was approved. The finder will propose a pickup time.', 'claim_dec:' || p_claim);
  else
    update claims set status = 'rejected', decision_note = nullif(trim(coalesce(p_note,'')), '') where id = p_claim;
    perform push_note(c.claimant_id, 'claim_rejected',
      'Your claim on "' || it.title || '" was not approved.' ||
      case when nullif(trim(coalesce(p_note,'')), '') is null then '' else ' Reason: ' || trim(p_note) end,
      'claim_dec:' || p_claim);
  end if;
end $$;

create function confirm_collection(p_claim uuid) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype;
begin
  if my_role() is null or my_role() not in ('security','admin') then raise exception 'Security personnel only'; end if;
  select * into c from claims where id = p_claim for update;
  if not found or c.status <> 'approved' then raise exception 'There is no approved claim to hand over'; end if;
  select * into it from items where id = c.item_id;
  update claims set status = 'collected', collected_at = now(), collected_by = auth.uid() where id = p_claim;
  update items set status = 'returned' where id = it.id;
  perform push_note(c.claimant_id, 'collected', 'Your item "' || it.title || '" was handed over to you.', 'collected-c:' || p_claim);
  perform push_note(it.created_by, 'collected', 'The item "' || it.title || '" you found was returned to its owner. Thank you!', 'collected-f:' || p_claim);
end $$;

create function handover_list() returns json language sql stable security definer set search_path=public as $$
  select case when my_role() in ('security','admin') then coalesce((
    select json_agg(x order by x.created_at desc) from (
      select c.id, c.status, c.schedule_state, c.agreed_for, c.collected_at, c.created_at, i.title,
             p.full_name as claimant_name, p.lrn as claimant_lrn, p.strand_section as claimant_section
      from claims c join items i on i.id = c.item_id join profiles p on p.id = c.claimant_id
      where c.status = 'approved' or (c.status = 'collected' and c.collected_at > now() - interval '30 days')) x), '[]'::json)
  else null end $$;

alter table items drop column booth_id;
drop table booths;

-- Found-item reports stay private until the LFO confirms physical receipt.
alter table profiles add column found_post_restricted_until timestamptz;
alter table items
  add column handover_state text not null default 'not_required'
    check (handover_state in ('not_required','awaiting_review','awaiting_availability','awaiting_receipt','received')),
  add column handover_available_at timestamptz,
  add column handover_note text,
  add column handover_submitted_at timestamptz,
  add column received_at timestamptz,
  add column received_by uuid references profiles;
alter table notifications add column item_id uuid references items on delete set null;

create index items_handover_queue_idx on items (handover_state, created_at desc);
create index notifications_item_id_idx on notifications (item_id) where item_id is not null;

update items set handover_state = 'awaiting_review' where type = 'found' and status = 'pending';
update items set status = 'pending', handover_state = 'awaiting_availability'
where type = 'found' and status = 'approved';

insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
select i.created_by, 'handover_requested', true,
  'The LFO needs to receive "' || i.title || '" before it can remain available. Please submit a time you can bring it to the LFO from My Posts.',
  'legacy-handover:' || i.id, i.id
from items i
where i.type = 'found' and i.status = 'pending' and i.handover_state = 'awaiting_availability'
on conflict (user_id, dedupe_key) do nothing;

update schedule_proposals sp set status = 'superseded'
from claims c join items i on i.id = c.item_id
where sp.claim_id = c.id and i.type = 'found' and i.handover_state = 'awaiting_availability' and sp.status = 'open';
update claims c set schedule_state = 'none', agreed_for = null
from items i
where c.item_id = i.id and i.type = 'found' and i.handover_state = 'awaiting_availability'
  and c.status = 'approved';

drop policy if exists items_ins on items;
create policy items_ins on items for insert with check (
  is_approved()
  and created_by = auth.uid()
  and (
    (type = 'lost' and status = 'approved' and handover_state = 'not_required')
    or (
      type = 'found' and status = 'pending' and handover_state = 'awaiting_review'
      and not exists (
        select 1 from profiles p
        where p.id = auth.uid() and p.found_post_restricted_until > now()
      )
    )
  )
);

drop policy if exists item_photo_files on storage.objects;
create policy item_photo_files on storage.objects for select to authenticated using (
  is_approved() and bucket_id = 'item-photos' and exists (
    select 1 from item_photos p join items i on i.id = p.item_id
    where p.path = name and (
      i.status in ('approved','returned') or i.created_by = auth.uid() or my_role() = 'admin'
    )
  )
);

drop policy if exists claims_read on claims;
create policy claims_read on claims for select using (
  is_approved() and (claimant_id = auth.uid() or my_role() = 'admin')
);
drop policy if exists proofs_read on claim_proofs;
create policy proofs_read on claim_proofs for select using (
  is_approved() and exists (
    select 1 from claims c where c.id = claim_id and (c.claimant_id = auth.uid() or my_role() = 'admin')
  )
);
drop policy if exists sched_read on schedule_proposals;
create policy sched_read on schedule_proposals for select using (my_role() = 'admin');
drop policy if exists proof_finder_files on storage.objects;
create policy proof_finder_files on storage.objects for select to authenticated using (
  is_approved() and bucket_id = 'claim-proofs' and exists (
    select 1 from claim_proofs p join claims c on c.id = p.claim_id
    where p.path = name and (c.claimant_id = auth.uid() or my_role() = 'admin')
  )
);

create or replace function normalize_match_text(p_value text) returns text
language sql immutable set search_path = public as $$
  select lower(regexp_replace(trim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g'))
$$;
revoke all on function normalize_match_text(text) from public, anon, authenticated;

create or replace function notify_found_report_submitted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'found' and new.status = 'pending' and new.handover_state = 'awaiting_review' then
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (new.created_by, 'found_report_submitted', true,
      'Your found-item report "' || new.title || '" was submitted and is waiting for administrator review.',
      'found-submitted:' || new.id, new.id)
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end
$$;
revoke all on function notify_found_report_submitted() from public, anon, authenticated;
create trigger items_found_report_submitted
after insert on items for each row execute function notify_found_report_submitted();

create or replace function notify_on_publish() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'found' and new.status = 'approved' then
    if TG_OP = 'UPDATE' and old.status = 'approved' then return new; end if;
    insert into notifications (user_id, kind, body, dedupe_key, item_id)
    select id, 'new_post', 'A new found item is now available at the LFO: ' || new.title,
      'publish:' || new.id, new.id
    from profiles where role = 'student' and active
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end
$$;
revoke all on function notify_on_publish() from public, anon, authenticated;
drop trigger if exists items_publish on items;
create trigger items_publish after insert or update on items
for each row execute function notify_on_publish();

create or replace function notify_exact_lost_found_matches() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'UPDATE' and old.status is not distinct from new.status then return new; end if;
  if new.status <> 'approved' then return new; end if;

  if new.type = 'lost' then
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    select new.created_by, 'lost_found_match', true,
      'An exact match for your lost report "' || new.title || '" is available at the LFO: "' || f.title || '".',
      'lost-found-match:' || new.id || ':' || f.id, f.id
    from items f
    where f.type = 'found' and f.status = 'approved' and f.handover_state = 'received'
      and f.created_by <> new.created_by
      and f.category_id is not distinct from new.category_id
      and normalize_match_text(f.title) = normalize_match_text(new.title)
      and normalize_match_text(f.description) = normalize_match_text(new.description)
      and normalize_match_text(f.color) = normalize_match_text(new.color)
      and exists (select 1 from item_photos p where p.item_id = f.id)
    on conflict (user_id, dedupe_key) do nothing;
  elsif new.type = 'found' then
    if not exists (select 1 from item_photos p where p.item_id = new.id) then return new; end if;
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    select l.created_by, 'lost_found_match', true,
      'An exact match for your lost report "' || l.title || '" is available at the LFO: "' || new.title || '".',
      'lost-found-match:' || l.id || ':' || new.id, new.id
    from items l
    where l.type = 'lost' and l.status = 'approved' and l.created_by <> new.created_by
      and l.category_id is not distinct from new.category_id
      and normalize_match_text(l.title) = normalize_match_text(new.title)
      and normalize_match_text(l.description) = normalize_match_text(new.description)
      and normalize_match_text(l.color) = normalize_match_text(new.color)
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end
$$;
revoke all on function notify_exact_lost_found_matches() from public, anon, authenticated;
create trigger items_exact_lost_found_matches after insert or update on items
for each row execute function notify_exact_lost_found_matches();

create or replace function review_post(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  it items%rowtype;
  restriction_end timestamptz;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into it from items where id = p_id for update;
  if not found or it.type <> 'found' or it.status <> 'pending'
     or it.handover_state not in ('awaiting_review','awaiting_availability','awaiting_receipt') then
    raise exception 'This found-item report is not awaiting review';
  end if;
  if p_approve then
    if it.handover_state <> 'awaiting_review' then raise exception 'This report has already been approved'; end if;
    update items set handover_state = 'awaiting_availability', rejection_reason = null where id = p_id;
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (it.created_by, 'found_report_approved', true,
      'Your found-item report "' || it.title || '" was approved. The LFO needs to receive the item before it is listed. Please submit when you can bring it to the LFO from My Posts.',
      'found-approved:' || p_id, p_id)
    on conflict (user_id, dedupe_key) do nothing;
  else
    if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Please give a rejection reason (at least 5 characters)'; end if;
    restriction_end := now() + interval '24 hours';
    update items set status = 'rejected', handover_state = 'not_required', rejection_reason = trim(p_reason) where id = p_id;
    update profiles set found_post_restricted_until = restriction_end where id = it.created_by;
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (it.created_by, 'post_rejected', true,
      'Your found-item report "' || it.title || '" was rejected. Reason: ' || trim(p_reason) ||
      '. You cannot submit another found-item report until ' || to_char(restriction_end, 'YYYY-MM-DD HH24:MI TZ') || ' (24 hours).',
      'found-rejected:' || p_id, p_id)
    on conflict (user_id, dedupe_key) do nothing;
  end if;
end
$$;
revoke all on function review_post(uuid, boolean, text) from public, anon;
grant execute on function review_post(uuid, boolean, text) to authenticated;

create function submit_handover_availability(p_id uuid, p_available_at timestamptz, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare it items%rowtype;
begin
  if not exists (
    select 1 from profiles where id = auth.uid() and role = 'student' and status = 'approved' and active
  ) then raise exception 'Only active students can submit handover availability'; end if;
  if p_available_at is null or p_available_at <= now() then raise exception 'Choose a future date and time'; end if;
  if length(trim(coalesce(p_note, ''))) > 500 then raise exception 'The note must be 500 characters or fewer'; end if;
  select * into it from items where id = p_id and created_by = auth.uid() and type = 'found' for update;
  if not found or it.status <> 'pending' or it.handover_state not in ('awaiting_availability','awaiting_receipt') then
    raise exception 'This report is not waiting for handover availability';
  end if;
  update items set handover_state = 'awaiting_receipt', handover_available_at = p_available_at,
    handover_note = nullif(trim(coalesce(p_note, '')), ''), handover_submitted_at = now()
  where id = p_id;
  insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
  select id, 'handover_availability', true,
    'The reporter for "' || it.title || '" can bring the item to the LFO at ' ||
      to_char(p_available_at, 'YYYY-MM-DD HH24:MI TZ') || '.',
    'handover-availability:' || p_id || ':' || gen_random_uuid(), p_id
  from profiles where role = 'admin' and active
  on conflict (user_id, dedupe_key) do nothing;
end
$$;
revoke all on function submit_handover_availability(uuid, timestamptz, text) from public, anon;
grant execute on function submit_handover_availability(uuid, timestamptz, text) to authenticated;

create function receive_found_item(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare it items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into it from items where id = p_id for update;
  if not found or it.type <> 'found' or it.status <> 'pending' or it.handover_state <> 'awaiting_receipt'
    then raise exception 'This item is not waiting for LFO receipt'; end if;
  if not exists (select 1 from item_photos where item_id = p_id) then
    raise exception 'Attach at least one photo before marking the item received';
  end if;
  update items set status = 'approved', handover_state = 'received', received_at = now(), received_by = auth.uid()
  where id = p_id;
  insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (it.created_by, 'found_item_received', true,
    'The LFO received "' || it.title || '". Staff now manage the listing, ownership claims, claimant communication, and release.',
    'found-received:' || p_id, p_id)
  on conflict (user_id, dedupe_key) do nothing;
end
$$;
revoke all on function receive_found_item(uuid) from public, anon;
grant execute on function receive_found_item(uuid) to authenticated;

create or replace function submit_claim(p_item uuid, p_description text, p_details text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  it items%rowtype;
  me profiles%rowtype;
  cid uuid;
begin
  select * into me from profiles where id = auth.uid();
  if me.id is null or me.role is distinct from 'student'::user_role or me.active is not true or me.status is distinct from 'approved' then
    raise exception 'Only approved students can submit claims';
  end if;
  select * into it from items where id = p_item;
  if not found or it.type <> 'found' or it.status <> 'approved' or it.handover_state <> 'received' then
    raise exception 'This item is not available to claim';
  end if;
  if it.created_by = me.id then raise exception 'You cannot claim the item report you submitted'; end if;
  if length(trim(p_description)) < 10 or length(trim(p_details)) < 5 then
    raise exception 'Please describe the item and its identifying details';
  end if;
  insert into claims (item_id, claimant_id, claimant_name, description, identifying_details)
  values (p_item, me.id, me.full_name, trim(p_description), trim(p_details)) returning id into cid;
  insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
  select id, 'claim_submitted', true, 'A student submitted an ownership claim for "' || it.title || '". Review it in Admin → Claims.',
    'claim-new:' || cid, it.id
  from profiles where role = 'admin' and active
  on conflict (user_id, dedupe_key) do nothing;
  return cid;
end
$$;
revoke all on function submit_claim(uuid, text, text) from public, anon;
grant execute on function submit_claim(uuid, text, text) to authenticated;

create or replace function decide_claim(p_claim uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims%rowtype; it items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into c from claims where id = p_claim for update;
  if not found then raise exception 'Claim not found'; end if;
  select * into it from items where id = c.item_id for update;
  if it.type <> 'found' or it.status <> 'approved' or it.handover_state <> 'received' then
    raise exception 'The LFO must receive the item before reviewing claims';
  end if;
  if c.status <> 'pending' then raise exception 'This claim was already decided'; end if;
  if p_approve then
    if exists (select 1 from claims where item_id = c.item_id and status = 'approved') then
      raise exception 'Another claim is already approved for this item';
    end if;
    update claims set status = 'approved', decision_note = nullif(trim(coalesce(p_note, '')), '') where id = p_claim;
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (c.claimant_id, 'claim_approved', true,
      'The LFO approved your ownership claim for "' || it.title || '". Staff will coordinate pickup and release with you.' ||
      case when nullif(trim(coalesce(p_note, '')), '') is null then '' else ' Note: ' || trim(p_note) end,
      'claim-decision:' || p_claim, it.id)
    on conflict (user_id, dedupe_key) do nothing;
  else
    update claims set status = 'rejected', decision_note = nullif(trim(coalesce(p_note, '')), '') where id = p_claim;
    insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (c.claimant_id, 'claim_rejected', true,
      'The LFO did not approve your ownership claim for "' || it.title || '".' ||
      case when nullif(trim(coalesce(p_note, '')), '') is null then '' else ' Reason: ' || trim(p_note) end,
      'claim-decision:' || p_claim, it.id)
    on conflict (user_id, dedupe_key) do nothing;
  end if;
end
$$;
revoke all on function decide_claim(uuid, boolean, text) from public, anon;
grant execute on function decide_claim(uuid, boolean, text) to authenticated;

create or replace function admin_set_schedule(p_claim uuid, p_when timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare c claims%rowtype; it items%rowtype; proposal_id uuid;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into c from claims where id = p_claim for update;
  if not found or c.status <> 'approved' then raise exception 'The claim must be approved first'; end if;
  if p_when is null or p_when <= now() then raise exception 'Choose a time in the future'; end if;
  select * into it from items where id = c.item_id;
  if it.handover_state <> 'received' or it.status <> 'approved' then
    raise exception 'The item must be received by the LFO before scheduling release';
  end if;
  update schedule_proposals set status = 'superseded' where claim_id = p_claim and status = 'open';
  insert into schedule_proposals (claim_id, proposed_by, proposed_for)
  values (p_claim, auth.uid(), p_when) returning id into proposal_id;
  update schedule_proposals set status = 'accepted' where id = proposal_id;
  update claims set schedule_state = 'agreed', agreed_for = p_when where id = p_claim;
  insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (c.claimant_id, 'schedule_agreed', true,
    'The LFO scheduled release of "' || it.title || '" for ' || to_char(p_when, 'YYYY-MM-DD HH24:MI TZ') || '.',
    'lfo-schedule:' || proposal_id, it.id)
  on conflict (user_id, dedupe_key) do nothing;
end
$$;
revoke all on function admin_set_schedule(uuid, timestamptz) from public, anon;
grant execute on function admin_set_schedule(uuid, timestamptz) to authenticated;

revoke all on function propose_schedule(uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function accept_schedule(uuid) from public, anon, authenticated;

create or replace function confirm_collection(p_claim uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c claims%rowtype; it items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Only administrators can record LFO releases'; end if;
  select * into c from claims where id = p_claim for update;
  if not found or c.status <> 'approved' then raise exception 'There is no approved claim to release'; end if;
  select * into it from items where id = c.item_id for update;
  if it.type <> 'found' or it.status <> 'approved' or it.handover_state <> 'received' then
    raise exception 'The item is not held by the LFO';
  end if;
  update claims set status = 'collected', collected_at = now(), collected_by = auth.uid() where id = p_claim;
  update items set status = 'returned' where id = it.id;
  insert into notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (c.claimant_id, 'collected', true, 'The LFO released "' || it.title || '" to you. Thank you.',
    'collected-claim:' || p_claim, it.id)
  on conflict (user_id, dedupe_key) do nothing;
  insert into notifications (user_id, kind, body, dedupe_key, item_id)
  values (it.created_by, 'lfo_release_completed', 'The LFO completed the process for "' || it.title || '". Thank you for turning it in.',
    'lfo-release:' || p_claim, it.id)
  on conflict (user_id, dedupe_key) do nothing;
end
$$;
revoke all on function confirm_collection(uuid) from public, anon;
grant execute on function confirm_collection(uuid) to authenticated;

create or replace function handover_list() returns json
language sql stable security definer set search_path = public as $$
  select case when my_role() = 'admin' then coalesce((
    select json_agg(x order by x.created_at desc) from (
      select c.id, c.status, c.schedule_state, c.agreed_for, c.collected_at, c.created_at, i.title,
        p.full_name as claimant_name, p.lrn as claimant_lrn, p.strand_section as claimant_section
      from claims c join items i on i.id = c.item_id join profiles p on p.id = c.claimant_id
      where c.status = 'approved' or (c.status = 'collected' and c.collected_at > now() - interval '30 days')
    ) x
  ), '[]'::json) else null end
$$;
revoke all on function handover_list() from public, anon;
grant execute on function handover_list() to authenticated;

create or replace function withdraw_post(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update items set status = 'withdrawn'
  where id = p_id and created_by = auth.uid() and type = 'lost' and status = 'approved'
$$;
revoke all on function withdraw_post(uuid) from public, anon;
grant execute on function withdraw_post(uuid) to authenticated;

create or replace function admin_stats() returns json
language sql stable security definer set search_path = public as $$
  select case when my_role() = 'admin' then json_build_object(
    'total', (select count(*) from items),
    'lost', (select count(*) from items where type = 'lost' and status = 'approved'),
    'found', (select count(*) from items where type = 'found' and status = 'approved'),
    'pending', (select count(*) from items where handover_state = 'awaiting_review'),
    'awaiting_handover', (select count(*) from items where handover_state in ('awaiting_availability','awaiting_receipt')),
    'returned', (select count(*) from items where status = 'returned'),
    'pending_claims', (select count(*) from claims where status = 'pending'),
    'pending_registrations', (select count(*) from profiles where role = 'student' and status = 'pending')
  ) else null end
$$;

notify pgrst, 'reload schema';

alter table public.items
  add column if not exists handover_confirmed_at timestamptz,
  add column if not exists handover_confirmed_by uuid references public.profiles(id);

alter table public.items drop constraint if exists items_handover_state_check;
alter table public.items add constraint items_handover_state_check
  check (handover_state in (
    'not_required',
    'awaiting_review',
    'awaiting_availability',
    'awaiting_schedule_confirmation',
    'awaiting_receipt',
    'received'
  ));

update public.items
set handover_state = 'awaiting_schedule_confirmation'
where type = 'found'
  and status = 'pending'
  and handover_state = 'awaiting_receipt';

create table public.item_transaction_history (
  id bigint generated always as identity primary key,
  item_id uuid not null,
  event_type text not null,
  summary text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index item_transaction_history_item_created_idx
  on public.item_transaction_history (item_id, created_at);

alter table public.item_transaction_history enable row level security;
revoke all on public.item_transaction_history from anon, authenticated;
grant select on public.item_transaction_history to authenticated;
create policy item_transaction_history_admin_read
  on public.item_transaction_history for select to authenticated
  using (my_role() = 'admin');

insert into public.item_transaction_history (item_id, event_type, summary, details)
select id, 'history_tracking_started',
  'Transaction history tracking started at the current workflow stage.',
  jsonb_build_object('status', status, 'handover_state', handover_state)
from public.items
where type = 'found';

create or replace function public.record_item_workflow_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_name text;
  event_summary text;
  event_details jsonb := '{}'::jsonb;
  actor text;
begin
  if tg_op = 'INSERT' then
    if new.type <> 'found' then return new; end if;
    event_name := 'found_report_submitted';
    event_summary := 'Found-item report submitted for administrator approval.';
    event_details := jsonb_build_object(
      'status', new.status,
      'handover_state', new.handover_state,
      'title', new.title,
      'category_id', new.category_id,
      'description', new.description,
      'location', concat_ws(', ', new.building, new.area),
      'found_on', new.occurred_on,
      'found_at_time', new.occurred_time
    );
  else
    if new.type <> 'found' then return new; end if;

    if old.status is distinct from new.status and new.status = 'rejected' then
      event_name := 'found_report_rejected';
      event_summary := 'Administrator rejected the found-item report.';
      event_details := jsonb_build_object(
        'rejection_reason', new.rejection_reason,
        'restriction_until', now() + interval '24 hours'
      );
    elsif old.status is distinct from new.status and new.status = 'returned' then
      event_name := 'item_returned';
      event_summary := 'Administrator recorded the item as returned to its owner.';
      event_details := jsonb_build_object('status', new.status);
    elsif old.handover_state is distinct from new.handover_state then
      case new.handover_state
        when 'awaiting_availability' then
          event_name := 'found_report_approved';
          event_summary := 'Administrator approved the report and requested turnover availability.';
        when 'awaiting_schedule_confirmation' then
          event_name := 'turnover_availability_submitted';
          event_summary := 'Reporter submitted availability for bringing the item to the LFO.';
        when 'awaiting_receipt' then
          event_name := 'turnover_schedule_confirmed';
          event_summary := 'Administrator confirmed the LFO turnover schedule.';
        when 'received' then
          event_name := 'item_received_by_lfo';
          event_summary := 'Administrator confirmed physical receipt of the item at the LFO.';
        else
          return new;
      end case;
      event_details := jsonb_build_object(
        'handover_state', new.handover_state,
        'available_at', new.handover_available_at,
        'confirmed_at', new.handover_confirmed_at,
        'received_at', new.received_at,
        'handover_note', new.handover_note
      );
    elsif old.handover_available_at is distinct from new.handover_available_at
          and new.handover_state = 'awaiting_schedule_confirmation' then
      event_name := 'turnover_availability_updated';
      event_summary := 'Reporter updated availability for bringing the item to the LFO.';
      event_details := jsonb_build_object(
        'available_at', new.handover_available_at,
        'handover_note', new.handover_note
      );
    else
      return new;
    end if;
  end if;

  select nullif(trim(full_name), '') into actor
  from public.profiles
  where id = auth.uid();

  insert into public.item_transaction_history (
    item_id, event_type, summary, actor_id, actor_name, details
  )
  values (
    new.id, event_name, event_summary, auth.uid(), actor, event_details
  );
  return new;
end
$$;

revoke all on function public.record_item_workflow_history() from public, anon, authenticated;
create trigger items_workflow_history
  after insert or update on public.items
  for each row execute function public.record_item_workflow_history();

create or replace function public.record_claim_workflow_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_name text;
  event_summary text;
  actor text;
begin
  if tg_op = 'INSERT' then
    event_name := 'claim_submitted';
    event_summary := 'Student submitted an ownership claim for administrator review.';
  elsif old.status is distinct from new.status then
    case new.status
      when 'approved' then
        event_name := 'claim_approved';
        event_summary := 'Administrator approved the ownership claim.';
      when 'rejected' then
        event_name := 'claim_rejected';
        event_summary := 'Administrator rejected the ownership claim.';
      when 'collected' then
        event_name := 'item_released';
        event_summary := 'Administrator recorded release of the item to the claimant.';
      else
        return new;
    end case;
  else
    return new;
  end if;

  select nullif(trim(full_name), '') into actor
  from public.profiles
  where id = auth.uid();

  insert into public.item_transaction_history (
    item_id, event_type, summary, actor_id, actor_name, details
  )
  values (
    new.item_id,
    event_name,
    event_summary,
    auth.uid(),
    actor,
    jsonb_build_object(
      'claim_id', new.id,
      'claimant_id', new.claimant_id,
      'claimant_name', new.claimant_name,
      'status', new.status,
      'decision_note', new.decision_note,
      'collected_at', new.collected_at
    )
  );
  return new;
end
$$;

revoke all on function public.record_claim_workflow_history() from public, anon, authenticated;
create trigger claims_workflow_history
  after insert or update on public.claims
  for each row execute function public.record_claim_workflow_history();

create or replace function public.record_pickup_schedule_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  linked_item uuid;
  event_name text;
  event_summary text;
  actor text;
begin
  if old.status is not distinct from new.status then return new; end if;
  if new.status = 'accepted' then
    event_name := 'claim_pickup_scheduled';
    event_summary := 'Administrator scheduled claimant pickup.';
  elsif new.status = 'superseded' then
    event_name := 'claim_pickup_schedule_changed';
    event_summary := 'Administrator changed a previous pickup schedule.';
  else
    return new;
  end if;

  select item_id into linked_item from public.claims where id = new.claim_id;
  select nullif(trim(full_name), '') into actor
  from public.profiles
  where id = auth.uid();

  insert into public.item_transaction_history (
    item_id, event_type, summary, actor_id, actor_name, details
  )
  values (
    linked_item,
    event_name,
    event_summary,
    auth.uid(),
    actor,
    jsonb_build_object(
      'claim_id', new.claim_id,
      'schedule_id', new.id,
      'scheduled_for', new.proposed_for,
      'schedule_status', new.status
    )
  );
  return new;
end
$$;

revoke all on function public.record_pickup_schedule_history() from public, anon, authenticated;
create trigger schedule_proposals_workflow_history
  after update on public.schedule_proposals
  for each row execute function public.record_pickup_schedule_history();

drop policy if exists items_ins on public.items;
create policy items_ins on public.items for insert with check (
  is_approved()
  and created_by = auth.uid()
  and (
    (
      type = 'lost'
      and status = 'approved'
      and handover_state = 'not_required'
    )
    or (
      type = 'found'
      and status = 'pending'
      and handover_state = 'awaiting_review'
      and length(trim(title)) >= 3
      and category_id is not null
      and length(trim(description)) >= 10
      and occurred_on is not null
      and occurred_time is not null
      and nullif(trim(building), '') is not null
      and not exists (
        select 1
        from public.profiles p
        where p.id = auth.uid()
          and p.found_post_restricted_until > now()
      )
    )
  )
);

create or replace function public.guard_found_report_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.type = 'found'
     and old.handover_state = 'awaiting_review'
     and new.handover_state = 'awaiting_availability'
     and not exists (
       select 1 from public.item_photos where item_id = new.id
     ) then
    raise exception 'Attach at least one photo before approving this found-item report';
  end if;
  return new;
end
$$;

revoke all on function public.guard_found_report_approval() from public, anon, authenticated;
create trigger found_report_photo_required_for_approval
  before update on public.items
  for each row execute function public.guard_found_report_approval();

create or replace function public.review_post(
  p_id uuid,
  p_approve boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.items%rowtype;
  restriction_end timestamptz;
begin
  if my_role() is distinct from 'admin'::user_role then
    raise exception 'Administrators only';
  end if;

  select * into it from public.items where id = p_id for update;
  if not found or it.type <> 'found' or it.status <> 'pending'
     or it.handover_state not in (
       'awaiting_review',
       'awaiting_availability',
       'awaiting_schedule_confirmation',
       'awaiting_receipt'
     ) then
    raise exception 'This found-item report is not awaiting review';
  end if;

  if p_approve then
    if it.handover_state <> 'awaiting_review' then
      raise exception 'This report has already been approved';
    end if;
    update public.items
    set handover_state = 'awaiting_availability', rejection_reason = null
    where id = p_id;
    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (
      it.created_by,
      'found_report_approved',
      true,
      'Your found-item report "' || it.title ||
        '" was approved. The LFO needs to receive the item before it is listed. Please submit when you can bring it to the LFO from My Posts.',
      'found-approved:' || p_id,
      p_id
    )
    on conflict (user_id, dedupe_key) do nothing;
    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    select id, 'handover_availability_requested', true,
      'Found-item report "' || it.title ||
        '" was approved. Ask the reporter for a time to bring it to the LFO.',
      'handover-ask-availability:' || p_id, p_id
    from public.profiles
    where role = 'admin' and active
    on conflict (user_id, dedupe_key) do nothing;
  else
    if length(trim(coalesce(p_reason, ''))) < 5 then
      raise exception 'Please give a reason for rejecting (at least 5 characters)';
    end if;
    restriction_end := now() + interval '24 hours';
    update public.items
    set status = 'rejected', handover_state = 'not_required', rejection_reason = trim(p_reason)
    where id = p_id;
    update public.profiles
    set found_post_restricted_until = restriction_end
    where id = it.created_by;
    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (
      it.created_by,
      'post_rejected',
      true,
      'Your found-item report "' || it.title || '" was rejected. Reason: ' || trim(p_reason) ||
        '. You cannot submit another found-item report until ' ||
        to_char(restriction_end, 'YYYY-MM-DD HH24:MI TZ') || ' (24 hours).',
      'found-rejected:' || p_id,
      p_id
    )
    on conflict (user_id, dedupe_key) do nothing;
  end if;
end
$$;

revoke all on function public.review_post(uuid, boolean, text) from public, anon;
grant execute on function public.review_post(uuid, boolean, text) to authenticated;

create or replace function public.submit_handover_availability(
  p_id uuid,
  p_available_at timestamptz,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.items%rowtype;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'student'
      and status = 'approved'
      and active
  ) then
    raise exception 'Only active students can submit handover availability';
  end if;
  if p_available_at is null or p_available_at <= now() then
    raise exception 'Choose a future date and time';
  end if;
  if length(trim(coalesce(p_note, ''))) > 500 then
    raise exception 'The note must be 500 characters or fewer';
  end if;

  select * into it
  from public.items
  where id = p_id and created_by = auth.uid() and type = 'found'
  for update;
  if not found or it.status <> 'pending'
     or it.handover_state not in ('awaiting_availability','awaiting_schedule_confirmation') then
    raise exception 'This report is not waiting for handover availability';
  end if;

  update public.items
  set handover_state = 'awaiting_schedule_confirmation',
      handover_available_at = p_available_at,
      handover_note = nullif(trim(coalesce(p_note, '')), ''),
      handover_submitted_at = now()
  where id = p_id;

  insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
  select id, 'handover_availability', true,
    'The reporter for "' || it.title || '" can bring the item to the LFO at ' ||
      to_char(p_available_at, 'YYYY-MM-DD HH24:MI TZ') ||
      '. Confirm the turnover schedule or ask the reporter to submit another time.',
    'handover-availability:' || p_id || ':' || gen_random_uuid(), p_id
  from public.profiles
  where role = 'admin' and active
  on conflict (user_id, dedupe_key) do nothing;

  insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (
    auth.uid(),
    'handover_availability_submitted',
    true,
    'Your availability for bringing "' || it.title ||
      '" to the LFO was sent. Wait for an administrator to confirm the turnover schedule.',
    'handover-availability-submitted:' || p_id || ':' || gen_random_uuid(),
    p_id
  )
  on conflict (user_id, dedupe_key) do nothing;
end
$$;

revoke all on function public.submit_handover_availability(uuid, timestamptz, text) from public, anon;
grant execute on function public.submit_handover_availability(uuid, timestamptz, text) to authenticated;

create or replace function public.confirm_handover_schedule(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then
    raise exception 'Administrators only';
  end if;

  select * into it
  from public.items
  where id = p_id
  for update;
  if not found or it.type <> 'found' or it.status <> 'pending'
     or it.handover_state <> 'awaiting_schedule_confirmation' then
    raise exception 'This report is not waiting for schedule confirmation';
  end if;
  if it.handover_available_at is null or it.handover_available_at <= now() then
    raise exception 'The reporter availability has passed; ask them to submit a new time';
  end if;

  update public.items
  set handover_state = 'awaiting_receipt',
      handover_confirmed_at = now(),
      handover_confirmed_by = auth.uid()
  where id = p_id;

  insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (
    it.created_by,
    'handover_schedule_confirmed',
    true,
    'The LFO confirmed the turnover schedule for "' || it.title || '" at ' ||
      to_char(it.handover_available_at, 'YYYY-MM-DD HH24:MI TZ') ||
      '. Please bring the item to the LFO at that time. The item will not be listed for claims until staff confirms receipt.',
    'handover-schedule-confirmed:' || p_id,
    p_id
  )
  on conflict (user_id, dedupe_key) do nothing;
end
$$;

revoke all on function public.confirm_handover_schedule(uuid) from public, anon;
grant execute on function public.confirm_handover_schedule(uuid) to authenticated;

create or replace function public.admin_stats()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select case when my_role() = 'admin' then json_build_object(
    'total', (select count(*) from public.items),
    'lost', (select count(*) from public.items where type = 'lost' and status = 'approved'),
    'found', (select count(*) from public.items where type = 'found' and status = 'approved'),
    'pending', (select count(*) from public.items where handover_state = 'awaiting_review'),
    'awaiting_handover', (
      select count(*) from public.items
      where handover_state in (
        'awaiting_availability',
        'awaiting_schedule_confirmation',
        'awaiting_receipt'
      )
    ),
    'returned', (select count(*) from public.items where status = 'returned'),
    'pending_claims', (select count(*) from public.claims where status = 'pending'),
    'pending_registrations', (
      select count(*) from public.profiles where role = 'student' and status = 'pending'
    )
  ) else null end
$$;

notify pgrst, 'reload schema';

drop policy if exists photos_ins on public.item_photos;
create policy photos_ins on public.item_photos
for insert
with check (
  is_approved()
  and created_by = auth.uid()
  and exists (
    select 1
    from public.items i
    where i.id = item_id
      and i.created_by = auth.uid()
  )
);

create or replace function public.enforce_item_photo_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  photo_count integer;
begin
  perform 1
  from public.items
  where id = new.item_id
  for update;
  if not found then
    raise exception 'Item not found';
  end if;

  select count(*) into photo_count
  from public.item_photos
  where item_id = new.item_id;
  if photo_count >= 5 then
    raise exception 'A maximum of 5 photos can be attached to an item';
  end if;

  return new;
end
$$;

revoke all on function public.enforce_item_photo_limit() from public, anon, authenticated;
drop trigger if exists item_photos_limit on public.item_photos;
create trigger item_photos_limit
before insert on public.item_photos
for each row execute function public.enforce_item_photo_limit();

notify pgrst, 'reload schema';

create or replace function public.notify_found_report_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.type = 'found'
     and new.status = 'pending'
     and new.handover_state = 'awaiting_review'
     and my_role() is distinct from 'admin'::user_role then
    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (
      new.created_by,
      'found_report_submitted',
      true,
      'Your found-item report "' || new.title || '" was submitted and is waiting for administrator review.',
      'found-submitted:' || new.id,
      new.id
    )
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end
$$;

create or replace function public.publish_admin_found_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then
    raise exception 'Administrators only';
  end if;

  select * into it
  from public.items
  where id = p_id
    and created_by = auth.uid()
    and type = 'found'
  for update;

  if not found or it.status <> 'pending'
     or it.handover_state <> 'awaiting_review' then
    raise exception 'This administrator-found item is not waiting to be listed';
  end if;

  if not exists (
    select 1 from public.item_photos where item_id = it.id
  ) then
    raise exception 'Attach at least one photo before listing the item';
  end if;

  update public.items
  set status = 'approved',
      handover_state = 'received',
      received_at = now(),
      received_by = auth.uid()
  where id = it.id;
end
$$;

revoke all on function public.publish_admin_found_item(uuid) from public, anon;
grant execute on function public.publish_admin_found_item(uuid) to authenticated;

notify pgrst, 'reload schema';

create policy student_pending_found_post_photo_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'item-photos'
  and (storage.foldername(name))[1] = auth.uid()::text
  and public.my_role() = 'student'::public.user_role
  and public.is_approved()
  and exists (
    select 1
    from public.item_photos photo
    join public.items item on item.id = photo.item_id
    where photo.path = storage.objects.name
      and item.created_by = auth.uid()
      and item.type = 'found'
      and item.status = 'withdrawn'
      and item.handover_state = 'awaiting_review'
  )
);

create function public.begin_found_post_deletion(p_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  report public.items%rowtype;
  photo_paths text[];
begin
  if auth.uid() is null
     or public.my_role() is distinct from 'student'::public.user_role
     or not public.is_approved() then
    raise exception 'Approved students only';
  end if;

  select *
  into report
  from public.items
  where id = p_id and created_by = auth.uid()
  for update;

  if not found
     or report.type <> 'found'
     or report.handover_state <> 'awaiting_review'
     or report.status not in ('pending', 'withdrawn') then
    raise exception 'Only your found reports awaiting administrator review can be deleted';
  end if;

  if report.status = 'pending' then
    update public.items
    set status = 'withdrawn'
    where id = p_id;

    insert into public.item_transaction_history (
      item_id, event_type, summary, actor_id, details
    )
    values (
      p_id,
      'found_report_withdrawn',
      'The reporter deleted the found-item report before administrator review.',
      auth.uid(),
      jsonb_build_object('title', report.title, 'status', 'withdrawn')
    );

    delete from public.notifications
    where item_id = p_id;
  end if;

  select coalesce(array_agg(photo.path), array[]::text[])
  into photo_paths
  from public.item_photos photo
  where photo.item_id = p_id
    and exists (
      select 1
      from storage.objects object
      where object.bucket_id = 'item-photos'
        and object.name = photo.path
    );

  return photo_paths;
end;
$$;

revoke all on function public.begin_found_post_deletion(uuid) from public, anon;
grant execute on function public.begin_found_post_deletion(uuid) to authenticated;

create function public.finish_found_post_deletion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or public.my_role() is distinct from 'student'::public.user_role
     or not public.is_approved() then
    raise exception 'Approved students only';
  end if;

  if not exists (
    select 1
    from public.items
    where id = p_id
      and created_by = auth.uid()
      and type = 'found'
      and status = 'withdrawn'
      and handover_state = 'awaiting_review'
  ) then
    raise exception 'This found-item report is not ready to be deleted';
  end if;

  if exists (
    select 1
    from public.item_photos photo
    join storage.objects object
      on object.bucket_id = 'item-photos'
      and object.name = photo.path
    where photo.item_id = p_id
  ) then
    raise exception 'Delete the report photos before finishing deletion';
  end if;

  delete from public.items
  where id = p_id
    and created_by = auth.uid()
    and type = 'found'
    and status = 'withdrawn'
    and handover_state = 'awaiting_review';

  if not found then
    raise exception 'This found-item report is no longer available to delete';
  end if;
end;
$$;

revoke all on function public.finish_found_post_deletion(uuid) from public, anon;
grant execute on function public.finish_found_post_deletion(uuid) to authenticated;

notify pgrst, 'reload schema';

