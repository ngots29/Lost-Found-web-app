-- Allow administrators to publish their own found-item posts after adding a photo.
create or replace function public.publish_admin_found_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.items%rowtype;
begin
  if public.my_role() is distinct from 'admin'::public.user_role then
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
