-- Enable students to delete their found-item reports before administrator review.
create table if not exists public.item_transaction_history (
  id bigint generated always as identity primary key,
  item_id uuid not null,
  event_type text not null,
  summary text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists item_transaction_history_item_created_idx
  on public.item_transaction_history (item_id, created_at);

alter table public.item_transaction_history enable row level security;
revoke all on public.item_transaction_history from anon, authenticated;
grant select on public.item_transaction_history to authenticated;

drop policy if exists item_transaction_history_admin_read on public.item_transaction_history;
create policy item_transaction_history_admin_read
  on public.item_transaction_history for select to authenticated
  using (my_role() = 'admin');

drop policy if exists student_pending_found_post_photo_delete on storage.objects;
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

create or replace function public.begin_found_post_deletion(p_id uuid)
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

create or replace function public.finish_found_post_deletion(p_id uuid)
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
