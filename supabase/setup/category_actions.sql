-- Ensure administrators can delete unused item types on existing projects.
grant delete on table public.categories to authenticated;

drop policy if exists categories_admin_delete on public.categories;
create policy categories_admin_delete on public.categories
  for delete to authenticated
  using (public.my_role() = 'admin'::public.user_role);
