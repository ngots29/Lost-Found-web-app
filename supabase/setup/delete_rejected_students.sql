alter table public.items
  add column if not exists handover_confirmed_at timestamptz,
  add column if not exists handover_confirmed_by uuid references public.profiles(id);

create or replace function public.prepare_rejected_student_deletion(p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  student_row public.profiles%rowtype;
  item_ids uuid[];
  claim_ids uuid[];
  avatar_paths text[];
  item_photo_paths text[];
  claim_proof_paths text[];
begin
  select * into student_row
  from public.profiles
  where id = p_student_id
  for update;

  if not found or student_row.role <> 'student' or student_row.status <> 'rejected' then
    raise exception 'Only rejected student accounts can be deleted';
  end if;

  select coalesce(array_agg(i.id), array[]::uuid[])
  into item_ids
  from public.items i
  where i.created_by = p_student_id;

  select coalesce(array_agg(c.id), array[]::uuid[])
  into claim_ids
  from public.claims c
  where c.claimant_id = p_student_id or c.item_id = any(item_ids);

  avatar_paths := case
    when student_row.avatar_url is null then array[]::text[]
    else array[student_row.avatar_url]
  end;

  select coalesce(array_agg(distinct photo.path), array[]::text[])
  into item_photo_paths
  from public.item_photos photo
  where photo.created_by = p_student_id or photo.item_id = any(item_ids);

  select coalesce(array_agg(distinct proof.path), array[]::text[])
  into claim_proof_paths
  from public.claim_proofs proof
  where proof.claim_id = any(claim_ids);

  return jsonb_build_object(
    'avatar_paths', avatar_paths,
    'item_photo_paths', item_photo_paths,
    'claim_proof_paths', claim_proof_paths
  );
end;
$$;

revoke all on function public.prepare_rejected_student_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_rejected_student_deletion(uuid) to service_role;

create or replace function public.delete_rejected_student_records(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  student_row public.profiles%rowtype;
  item_ids uuid[];
  claim_ids uuid[];
  proposal_ids uuid[];
begin
  select * into student_row
  from public.profiles
  where id = p_student_id
  for update;

  if not found or student_row.role <> 'student' or student_row.status <> 'rejected' then
    raise exception 'Only rejected student accounts can be deleted';
  end if;

  select coalesce(array_agg(i.id), array[]::uuid[])
  into item_ids
  from public.items i
  where i.created_by = p_student_id;

  select coalesce(array_agg(c.id), array[]::uuid[])
  into claim_ids
  from public.claims c
  where c.claimant_id = p_student_id or c.item_id = any(item_ids);

  select coalesce(array_agg(sp.id), array[]::uuid[])
  into proposal_ids
  from public.schedule_proposals sp
  where sp.proposed_by = p_student_id or sp.claim_id = any(claim_ids);

  if exists (
    select 1
    from storage.objects so
    where (so.bucket_id = 'avatars'
        and (so.name like p_student_id::text || '/%' or so.name = student_row.avatar_url))
       or (so.bucket_id = 'item-photos'
        and (so.name like p_student_id::text || '/%'
          or so.name in (
            select photo.path from public.item_photos photo
            where photo.created_by = p_student_id or photo.item_id = any(item_ids)
          )))
       or (so.bucket_id = 'claim-proofs'
        and (so.name like p_student_id::text || '/%'
          or so.name in (
            select proof.path from public.claim_proofs proof
            where proof.claim_id = any(claim_ids)
          )))
  ) then
    raise exception 'Remove all files associated with this student before deleting the account';
  end if;

  update public.profiles set reviewed_by = null where reviewed_by = p_student_id;
  update public.items
  set received_by = null, handover_confirmed_by = null
  where received_by = p_student_id or handover_confirmed_by = p_student_id;
  update public.claims set collected_by = null
  where collected_by = p_student_id and not (id = any(claim_ids));
  update public.announcements set created_by = null where created_by = p_student_id;
  update public.item_transaction_history
  set actor_id = null, actor_name = null
  where actor_id = p_student_id;

  delete from public.notifications n
  where n.user_id = p_student_id
     or n.item_id = any(item_ids)
     or exists (
       select 1 from unnest(claim_ids || proposal_ids) as related(id)
       where n.dedupe_key like '%' || related.id::text
     );

  delete from public.item_transaction_history
  where item_id = any(item_ids);

  delete from public.schedule_proposals
  where id = any(proposal_ids);

  delete from public.claims
  where id = any(claim_ids);

  delete from public.item_photos
  where created_by = p_student_id or item_id = any(item_ids);

  delete from public.items
  where id = any(item_ids);
end;
$$;

revoke all on function public.delete_rejected_student_records(uuid) from public, anon, authenticated;
grant execute on function public.delete_rejected_student_records(uuid) to service_role;

notify pgrst, 'reload schema';
