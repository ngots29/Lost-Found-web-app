-- Shared notifications and claims

-- Claims, proofs, pickup scheduling, security handover, account access
alter table profiles add column active boolean not null default true;
create or replace function public.my_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and active
$$;
create type claim_status as enum ('pending','approved','rejected','collected');
create function is_finder(p_item uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from items where id = p_item and created_by = auth.uid()) $$;

create table claims (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items on delete cascade,
  claimant_id uuid not null references profiles,
  claimant_name text not null,
  description text not null, identifying_details text not null,
  status claim_status not null default 'pending', decision_note text,
  schedule_state text not null default 'none' check (schedule_state in ('none','awaiting_claimant','awaiting_finder','agreed','disputed')),
  agreed_for timestamptz, collected_at timestamptz, collected_by uuid references profiles,
  created_at timestamptz not null default now(), unique (item_id, claimant_id));
create table claim_proofs (id uuid primary key default gen_random_uuid(), claim_id uuid not null references claims on delete cascade,
  path text not null unique, created_at timestamptz default now());
create table schedule_proposals (id uuid primary key default gen_random_uuid(), claim_id uuid not null references claims on delete cascade,
  proposed_by uuid not null references profiles, proposed_for timestamptz not null, note text,
  status text not null default 'open' check (status in ('open','accepted','superseded')), created_at timestamptz default now());

alter table claims enable row level security; alter table claim_proofs enable row level security; alter table schedule_proposals enable row level security;
create policy claims_read on claims for select using (claimant_id = auth.uid() or is_finder(item_id) or my_role() = 'admin');
create policy proofs_read on claim_proofs for select using (exists (select 1 from claims c where c.id = claim_id and (c.claimant_id = auth.uid() or is_finder(c.item_id) or my_role() = 'admin')));
create policy proofs_ins on claim_proofs for insert with check (exists (select 1 from claims c where c.id = claim_id and c.claimant_id = auth.uid() and c.status = 'pending')
  and (select count(*) from claim_proofs p where p.claim_id = claim_proofs.claim_id) < 3);
create policy sched_read on schedule_proposals for select using (exists (select 1 from claims c where c.id = claim_id and (c.claimant_id = auth.uid() or is_finder(c.item_id) or my_role() = 'admin')));
create policy proof_finder_files on storage.objects for select to authenticated using (bucket_id = 'claim-proofs' and exists (
  select 1 from claim_proofs p join claims c on c.id = p.claim_id where p.path = name and is_finder(c.item_id)));

create function push_note(p_user uuid, p_kind text, p_body text, p_key text) returns void language sql security definer set search_path=public as
$$ insert into notifications (user_id,kind,important,body,dedupe_key) values (p_user,p_kind,true,p_body,p_key) on conflict (user_id,dedupe_key) do nothing $$;
revoke all on function push_note(uuid,text,text,text) from public, anon, authenticated;

create function submit_claim(p_item uuid, p_description text, p_details text) returns uuid language plpgsql security definer set search_path=public as $$
declare it items%rowtype; me profiles%rowtype; cid uuid;
begin
  select * into me from profiles where id = auth.uid();
  if me.id is null or me.role is distinct from 'student'::user_role or me.active is not true then raise exception 'Only active students can claim items'; end if;
  select * into it from items where id = p_item;
  if not found or it.type <> 'found' or it.status <> 'approved' then raise exception 'This item is not available to claim'; end if;
  if it.created_by = me.id then raise exception 'You cannot claim your own post'; end if;
  if length(trim(p_description)) < 10 or length(trim(p_details)) < 5 then raise exception 'Please describe the item and its identifying details'; end if;
  insert into claims (item_id, claimant_id, claimant_name, description, identifying_details) values (p_item, me.id, me.full_name, trim(p_description), trim(p_details)) returning id into cid;
  perform push_note(it.created_by, 'claim_submitted', 'Someone submitted a claim on "' || it.title || '". Please review it.', 'claim_new:' || cid);
  return cid;
end $$;

create function decide_claim(p_claim uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype; b text;
begin
  select * into c from claims where id = p_claim for update;
  if not found then raise exception 'Claim not found'; end if;
  select * into it from items where id = c.item_id;
  if it.created_by is distinct from auth.uid() and my_role() is distinct from 'admin'::user_role then raise exception 'Not allowed'; end if;
  if c.status <> 'pending' then raise exception 'This claim was already decided'; end if;
  if p_approve then
    if exists (select 1 from claims where item_id = c.item_id and status = 'approved') then raise exception 'Another claim is already approved for this item'; end if;
    update claims set status = 'approved', decision_note = nullif(trim(coalesce(p_note,'')),'') where id = p_claim;
    select name into b from booths where id = it.booth_id;
    perform push_note(c.claimant_id, 'claim_approved', 'Your claim on "' || it.title || '" was approved. Collect it at ' || b || '. The finder will propose a pickup time.', 'claim_dec:' || p_claim);
  else
    update claims set status = 'rejected', decision_note = nullif(trim(coalesce(p_note,'')), '') where id = p_claim;
    perform push_note(c.claimant_id, 'claim_rejected',
      'Your claim on "' || it.title || '" was not approved.' ||
      case when nullif(trim(coalesce(p_note,'')), '') is null then '' else ' Reason: ' || trim(p_note) end,
      'claim_dec:' || p_claim);
  end if;
end $$;

create function propose_schedule(p_claim uuid, p_when timestamptz, p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype; is_f boolean; is_c boolean; pid uuid; n int; other uuid; a record;
begin
  select * into c from claims where id = p_claim for update;
  if not found then raise exception 'Claim not found'; end if;
  select * into it from items where id = c.item_id;
  is_f := it.created_by = auth.uid(); is_c := c.claimant_id = auth.uid();
  if not (is_f or is_c) then raise exception 'Not allowed'; end if;
  if c.status <> 'approved' then raise exception 'The claim must be approved first'; end if;
  if p_when <= now() then raise exception 'Choose a time in the future'; end if;
  if c.schedule_state = 'agreed' or c.schedule_state = 'disputed'
     or (c.schedule_state = 'none' and not is_f) or (c.schedule_state = 'awaiting_claimant' and not is_c) or (c.schedule_state = 'awaiting_finder' and not is_f)
  then raise exception 'It is not your turn to propose a time'; end if;
  if c.schedule_state <> 'none' and length(trim(coalesce(p_note,''))) < 5 then raise exception 'Please give a reason for asking for another time'; end if;
  update schedule_proposals set status = 'superseded' where claim_id = p_claim and status = 'open';
  insert into schedule_proposals (claim_id, proposed_by, proposed_for, note) values (p_claim, auth.uid(), p_when, nullif(trim(coalesce(p_note,'')),'')) returning id into pid;
  select count(*) into n from schedule_proposals where claim_id = p_claim;
  other := case when is_f then c.claimant_id else it.created_by end;
  if n >= 4 then
    update claims set schedule_state = 'disputed' where id = p_claim;
    for a in select id from profiles where role = 'admin' loop perform push_note(a.id, 'schedule_dispute', 'The finder and claimant could not agree on a pickup time for "' || it.title || '".', 'dispute:' || p_claim); end loop;
    perform push_note(it.created_by, 'schedule_dispute', 'An administrator will set the pickup time for "' || it.title || '".', 'dispute-f:' || p_claim);
    perform push_note(c.claimant_id, 'schedule_dispute', 'An administrator will set the pickup time for "' || it.title || '".', 'dispute-c:' || p_claim);
  else
    update claims set schedule_state = case when is_f then 'awaiting_claimant' else 'awaiting_finder' end where id = p_claim;
    perform push_note(other, 'schedule_proposed', 'A pickup time was proposed for "' || it.title || '". Please respond.', 'sched:' || pid);
  end if;
end $$;

create function accept_schedule(p_claim uuid) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype; p schedule_proposals%rowtype;
begin
  select * into c from claims where id = p_claim for update;
  if not found then raise exception 'Claim not found'; end if;
  select * into it from items where id = c.item_id;
  if not (it.created_by = auth.uid() or c.claimant_id = auth.uid()) then raise exception 'Not allowed'; end if;
  select * into p from schedule_proposals where claim_id = p_claim and status = 'open';
  if not found or c.schedule_state not in ('awaiting_claimant','awaiting_finder') then raise exception 'There is no proposal to accept'; end if;
  if p.proposed_by = auth.uid() then raise exception 'You cannot accept your own proposal'; end if;
  update schedule_proposals set status = 'accepted' where id = p.id;
  update claims set schedule_state = 'agreed', agreed_for = p.proposed_for where id = p_claim;
  perform push_note(c.claimant_id, 'schedule_agreed', 'Pickup agreed for "' || it.title || '".', 'agreed:' || p.id);
  perform push_note(it.created_by, 'schedule_agreed', 'Pickup agreed for "' || it.title || '".', 'agreed:' || p.id);
end $$;

create function admin_set_schedule(p_claim uuid, p_when timestamptz) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype; k uuid := gen_random_uuid();
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into c from claims where id = p_claim for update;
  if not found or c.status <> 'approved' then raise exception 'The claim must be approved first'; end if;
  if p_when <= now() then raise exception 'Choose a time in the future'; end if;
  select * into it from items where id = c.item_id;
  update schedule_proposals set status = 'superseded' where claim_id = p_claim and status = 'open';
  update claims set schedule_state = 'agreed', agreed_for = p_when where id = p_claim;
  perform push_note(c.claimant_id, 'schedule_agreed', 'An administrator set the pickup time for "' || it.title || '".', 'admin-sched:' || k);
  perform push_note(it.created_by, 'schedule_agreed', 'An administrator set the pickup time for "' || it.title || '".', 'admin-sched:' || k);
end $$;

create function confirm_collection(p_claim uuid, p_booth smallint) returns void language plpgsql security definer set search_path=public as $$
declare c claims%rowtype; it items%rowtype;
begin
  if my_role() is null or my_role() not in ('security','admin') then raise exception 'Security personnel only'; end if;
  select * into c from claims where id = p_claim for update;
  if not found or c.status <> 'approved' then raise exception 'There is no approved claim to hand over'; end if;
  select * into it from items where id = c.item_id;
  if it.booth_id <> p_booth then raise exception 'This item is assigned to a different booth'; end if;
  update claims set status = 'collected', collected_at = now(), collected_by = auth.uid() where id = p_claim;
  update items set status = 'returned' where id = it.id;
  perform push_note(c.claimant_id, 'collected', 'Your item "' || it.title || '" was handed over to you.', 'collected-c:' || p_claim);
  perform push_note(it.created_by, 'collected', 'The item "' || it.title || '" you found was returned to its owner. Thank you!', 'collected-f:' || p_claim);
end $$;

create function handover_list() returns json language sql stable security definer set search_path=public as $$
  select case when my_role() in ('security','admin') then coalesce((
    select json_agg(x order by x.created_at desc) from (
      select c.id, c.status, c.schedule_state, c.agreed_for, c.collected_at, c.created_at, i.title, i.booth_id, b.name as booth_name,
             p.full_name as claimant_name, p.lrn as claimant_lrn, p.strand_section as claimant_section
      from claims c join items i on i.id = c.item_id join booths b on b.id = i.booth_id join profiles p on p.id = c.claimant_id
      where c.status = 'approved' or (c.status = 'collected' and c.collected_at > now() - interval '30 days')) x), '[]'::json)
  else null end $$;

create function set_student_active(p_id uuid, p_active boolean) returns void language plpgsql security definer set search_path=public as $$
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  if p_active is null then raise exception 'Choose whether the account should be active'; end if;
  update profiles set active = p_active where id = p_id and role = 'student';
  if not found then raise exception 'Student account not found'; end if;
end $$;
revoke all on function set_student_active(uuid, boolean) from public, anon;
grant execute on function set_student_active(uuid, boolean) to authenticated;

-- Found items can only be returned through a security handover; lost posts can be closed by their owner.
create or replace function mark_returned(p_id uuid) returns void language sql security definer set search_path=public as
$$ update items set status = 'returned' where id = p_id and created_by = auth.uid() and status = 'approved' and type = 'lost' $$;
create or replace function withdraw_post(p_id uuid) returns void language sql security definer set search_path=public as
$$ update items set status = 'withdrawn' where id = p_id and created_by = auth.uid() and status in ('pending','approved')
   and not exists (select 1 from claims where item_id = p_id and status = 'approved') $$;
create or replace function notify_on_publish() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status = 'approved' and old.status = 'pending' then
    insert into notifications (user_id, kind, body, dedupe_key)
    select id, 'new_post', 'A new ' || new.type || ' item was posted: ' || new.title, 'publish:' || new.id from profiles where role = 'student' and active
    on conflict (user_id, dedupe_key) do nothing;
  end if; return new; end $$;
create or replace function publish_announcement(p_title text, p_body text) returns uuid language plpgsql security definer set search_path=public as $$
declare a uuid;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  if length(trim(p_title)) < 3 or length(trim(p_body)) < 5 then raise exception 'Add a title and a message'; end if;
  insert into announcements (title, body) values (trim(p_title), trim(p_body)) returning id into a;
  insert into notifications (user_id, kind, body, dedupe_key)
  select id, 'announcement', trim(p_title) || ': ' || trim(p_body), 'ann:' || a from profiles where role = 'student' and active on conflict (user_id, dedupe_key) do nothing;
  return a;
end $$;
revoke all on function publish_announcement(text, text) from public, anon;
grant execute on function publish_announcement(text, text) to authenticated;
create or replace function admin_stats() returns json language sql stable security definer set search_path=public as $$
  select case when my_role() = 'admin' then json_build_object(
    'total', (select count(*) from items), 'lost', (select count(*) from items where type = 'lost' and status = 'approved'),
    'found', (select count(*) from items where type = 'found' and status = 'approved'), 'pending', (select count(*) from items where status = 'pending'),
    'returned', (select count(*) from items where status = 'returned'), 'pending_claims', (select count(*) from claims where status = 'pending'))
  else null end $$;

