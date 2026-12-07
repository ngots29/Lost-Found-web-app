-- Complete the claim review and LFO release workflow.

create or replace function public.my_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.decide_claim(
  p_claim uuid,
  p_approve boolean,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_item_id uuid;
  claim_row public.claims%rowtype;
  item_row public.items%rowtype;
begin
  if public.my_role() is distinct from 'admin'::public.user_role then
    raise exception 'Administrators only';
  end if;
  if p_approve is null then
    raise exception 'Choose whether to approve or reject the claim';
  end if;
  select c.item_id into target_item_id
  from public.claims c
  where c.id = p_claim;
  if not found then
    raise exception 'Claim not found';
  end if;

  select * into item_row
  from public.items
  where id = target_item_id
  for update;
  if not found then
    raise exception 'The claimed item is no longer available';
  end if;

  select * into claim_row
  from public.claims
  where id = p_claim
  for update;
  if not found then
    raise exception 'Claim not found';
  end if;
  if item_row.type <> 'found'
     or item_row.status <> 'approved'
     or item_row.handover_state <> 'received' then
    raise exception 'The LFO must receive the item before reviewing claims';
  end if;
  if claim_row.status <> 'pending' then
    raise exception 'This claim was already decided';
  end if;

  if p_approve then
    if exists (
      select 1
      from public.claims c
      where c.item_id = target_item_id
        and c.status = 'approved'
    ) then
      raise exception 'Another claim is already approved for this item';
    end if;

    update public.claims
    set status = 'approved',
        decision_note = nullif(trim(coalesce(p_note, '')), '')
    where id = p_claim;

    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (
      claim_row.claimant_id,
      'claim_approved',
      true,
      'The LFO approved your ownership claim for "' || item_row.title ||
        '". Staff will coordinate pickup and release with you.' ||
        case when nullif(trim(coalesce(p_note, '')), '') is null
          then ''
          else ' Note: ' || trim(p_note)
        end,
      'claim-decision:' || p_claim,
      item_row.id
    )
    on conflict (user_id, dedupe_key) do nothing;

    with rejected_claims as (
      update public.claims
      set status = 'rejected',
          decision_note = 'Another claim was approved for this item.'
      where item_id = target_item_id
        and id <> p_claim
        and status = 'pending'
      returning id, claimant_id
    )
    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    select
      rejected_claims.claimant_id,
      'claim_rejected',
      true,
      'The LFO did not approve your ownership claim for "' || item_row.title ||
        '" because another claim was approved.',
      'claim-decision:' || rejected_claims.id,
      item_row.id
    from rejected_claims
    on conflict (user_id, dedupe_key) do nothing;
  else
    update public.claims
    set status = 'rejected',
        decision_note = nullif(trim(coalesce(p_note, '')), '')
    where id = p_claim;

    insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
    values (
      claim_row.claimant_id,
      'claim_rejected',
      true,
      'The LFO did not approve your ownership claim for "' || item_row.title ||
        '".' || case when nullif(trim(coalesce(p_note, '')), '') is null
          then ''
          else ' Reason: ' || trim(p_note)
        end,
      'claim-decision:' || p_claim,
      item_row.id
    )
    on conflict (user_id, dedupe_key) do nothing;
  end if;
end
$$;

revoke all on function public.decide_claim(uuid, boolean, text) from public, anon;
grant execute on function public.decide_claim(uuid, boolean, text) to authenticated;

create or replace function public.submit_claim(
  p_item uuid,
  p_description text,
  p_details text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  item_row public.items%rowtype;
  student_row public.profiles%rowtype;
  claim_id uuid;
begin
  select * into student_row
  from public.profiles
  where id = auth.uid();
  if student_row.id is null
     or student_row.role is distinct from 'student'::public.user_role
     or student_row.active is not true
     or student_row.status is distinct from 'approved' then
    raise exception 'Only approved students can submit claims';
  end if;

  select * into item_row
  from public.items
  where id = p_item;
  if not found
     or item_row.type <> 'found'
     or item_row.status <> 'approved'
     or item_row.handover_state <> 'received' then
    raise exception 'This item is not available to claim';
  end if;
  if item_row.created_by = student_row.id then
    raise exception 'You cannot claim the item report you submitted';
  end if;
  if length(trim(coalesce(p_description, ''))) < 10
     or length(trim(coalesce(p_details, ''))) < 5 then
    raise exception 'Please describe the item and its identifying details';
  end if;

  insert into public.claims (item_id, claimant_id, claimant_name, description, identifying_details)
  values (p_item, student_row.id, student_row.full_name, trim(p_description), trim(p_details))
  returning id into claim_id;

  insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
  select id, 'claim_submitted', true,
    'A student submitted an ownership claim for "' || item_row.title || '". Review it in Admin → Claims.',
    'claim-new:' || claim_id, item_row.id
  from public.profiles
  where role = 'admin' and active
  on conflict (user_id, dedupe_key) do nothing;

  return claim_id;
end
$$;

revoke all on function public.submit_claim(uuid, text, text) from public, anon;
grant execute on function public.submit_claim(uuid, text, text) to authenticated;

create or replace function public.confirm_collection(p_claim uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_item_id uuid;
  claim_row public.claims%rowtype;
  item_row public.items%rowtype;
begin
  if public.my_role() is distinct from 'admin'::public.user_role then
    raise exception 'Only administrators can record LFO releases';
  end if;

  select c.item_id into target_item_id
  from public.claims c
  where c.id = p_claim;
  if not found then
    raise exception 'There is no approved claim to release';
  end if;

  select * into item_row
  from public.items
  where id = target_item_id
  for update;
  if not found then
    raise exception 'The item is no longer available';
  end if;

  select * into claim_row
  from public.claims
  where id = p_claim
  for update;
  if not found or claim_row.status <> 'approved' then
    raise exception 'There is no approved claim to release';
  end if;
  if claim_row.schedule_state <> 'agreed'
     or claim_row.agreed_for is null then
    raise exception 'Schedule a pickup before recording the release';
  end if;
  if claim_row.agreed_for > now() then
    raise exception 'The item cannot be released before its scheduled pickup time';
  end if;
  if item_row.type <> 'found'
     or item_row.status <> 'approved'
     or item_row.handover_state <> 'received' then
    raise exception 'The item is not held by the LFO';
  end if;

  update public.claims
  set status = 'collected',
      collected_at = now(),
      collected_by = auth.uid()
  where id = p_claim;

  update public.items
  set status = 'returned'
  where id = item_row.id;

  insert into public.notifications (user_id, kind, important, body, dedupe_key, item_id)
  values (
    claim_row.claimant_id,
    'collected',
    true,
    'The LFO released "' || item_row.title || '" to you. Thank you.',
    'collected-claim:' || p_claim,
    item_row.id
  )
  on conflict (user_id, dedupe_key) do nothing;

  insert into public.notifications (user_id, kind, body, dedupe_key, item_id)
  values (
    item_row.created_by,
    'lfo_release_completed',
    'The LFO completed the process for "' || item_row.title || '". Thank you for turning it in.',
    'lfo-release:' || p_claim,
    item_row.id
  )
  on conflict (user_id, dedupe_key) do nothing;
end
$$;

revoke all on function public.confirm_collection(uuid) from public, anon;
grant execute on function public.confirm_collection(uuid) to authenticated;

create or replace function public.set_student_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.my_role() is distinct from 'admin'::public.user_role then
    raise exception 'Administrators only';
  end if;
  if p_active is null then
    raise exception 'Choose whether the account should be active';
  end if;

  update public.profiles
  set active = p_active
  where id = p_id and role = 'student';
  if not found then
    raise exception 'Student account not found';
  end if;
end
$$;

revoke all on function public.set_student_active(uuid, boolean) from public, anon;
grant execute on function public.set_student_active(uuid, boolean) to authenticated;

create or replace function public.publish_announcement(p_title text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  announcement_id uuid;
begin
  if public.my_role() is distinct from 'admin'::public.user_role then
    raise exception 'Administrators only';
  end if;
  if length(trim(coalesce(p_title, ''))) < 3 or length(trim(coalesce(p_body, ''))) < 5 then
    raise exception 'Add a title and a message';
  end if;

  insert into public.announcements (title, body)
  values (trim(p_title), trim(p_body))
  returning id into announcement_id;

  insert into public.notifications (user_id, kind, body, dedupe_key)
  select id, 'announcement', trim(p_title) || ': ' || trim(p_body), 'ann:' || announcement_id
  from public.profiles
  where role = 'student' and active
  on conflict (user_id, dedupe_key) do nothing;

  return announcement_id;
end
$$;

revoke all on function public.publish_announcement(text, text) from public, anon;
grant execute on function public.publish_announcement(text, text) to authenticated;

notify pgrst, 'reload schema';
