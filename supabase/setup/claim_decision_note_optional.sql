-- Allow administrators to reject claims without entering a decision note.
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

notify pgrst, 'reload schema';
