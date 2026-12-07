-- Allow each authenticated user to permanently delete only their own notifications.
revoke delete on table public.notifications from anon, public;
grant delete on table public.notifications to authenticated;

drop policy if exists notes_del on public.notifications;
create policy notes_del on public.notifications
  for delete to authenticated
  using (user_id = auth.uid());
