-- Registration, account approval, and access

-- Manual registration with administrator approval (replaces the roster)
alter table profiles
  add column status text not null default 'approved' check (status in ('pending','approved','rejected')),
  add column student_id text, add column rejection_reason text,
  add column reviewed_by uuid references profiles, add column reviewed_at timestamptz;
alter table profiles alter column status set default 'pending';
create unique index profiles_lrn_key on profiles (lrn) where lrn is not null;
create unique index profiles_student_id_key on profiles (student_id) where student_id is not null;
drop table if exists student_roster;

create function is_approved() returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from profiles where id = auth.uid() and status = 'approved' and active) $$;

-- Every new sign-up starts as a pending student. Accounts made in the Supabase dashboard (no form data) are promoted by SQL.
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if m ?| array['full_name','lrn','student_id','strand_section'] then
    if length(trim(coalesce(m->>'full_name',''))) < 2 or coalesce(m->>'lrn','') !~ '^[0-9]{12}$'
       or length(trim(coalesce(m->>'student_id',''))) < 3 or length(trim(coalesce(m->>'strand_section',''))) < 2 then
      raise exception 'Invalid registration details';
    end if;
  end if;
  insert into profiles (id, role, status, full_name, lrn, student_id, strand_section, email)
  values (new.id, 'student', 'pending', nullif(trim(m->>'full_name'),''), nullif(trim(m->>'lrn'),''), nullif(trim(m->>'student_id'),''), nullif(trim(m->>'strand_section'),''), lower(new.email));
  return new;
end $$;

create function review_registration(p_id uuid, p_approve boolean, p_reason text default null) returns void language plpgsql security definer set search_path=public as $$
declare t profiles%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into t from profiles where id = p_id and role = 'student' for update;
  if not found then raise exception 'Student account not found'; end if;
  if p_approve then
    if t.status = 'approved' then raise exception 'This account is already approved'; end if;
    if t.full_name is null or t.lrn is null or t.student_id is null or t.strand_section is null then raise exception 'The registration details are incomplete'; end if;
    update profiles set status = 'approved', rejection_reason = null, reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_approved', 'Congratulations! Your account has been approved. You can now access the PCU Dasmariñas Lost and Found System.', 'reg:' || gen_random_uuid());
  else
    if t.status = 'rejected' then raise exception 'This account is already rejected'; end if;
    if length(trim(coalesce(p_reason,''))) < 5 then raise exception 'Please give a reason for rejecting (at least 5 characters)'; end if;
    update profiles set status = 'rejected', rejection_reason = trim(p_reason), reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_rejected', 'Your registration request has been rejected. Please review the administrator''s reason: ' || trim(p_reason), 'reg:' || gen_random_uuid());
  end if;
end $$;
revoke all on function review_registration(uuid,boolean,text) from public, anon; grant execute on function review_registration(uuid,boolean,text) to authenticated;

create or replace function admin_stats() returns json language sql stable security definer set search_path=public as $$
  select case when my_role() = 'admin' then json_build_object(
    'total', (select count(*) from items), 'lost', (select count(*) from items where type = 'lost' and status = 'approved'),
    'found', (select count(*) from items where type = 'found' and status = 'approved'), 'pending', (select count(*) from items where status = 'pending'),
    'returned', (select count(*) from items where status = 'returned'), 'pending_claims', (select count(*) from claims where status = 'pending'),
    'pending_registrations', (select count(*) from profiles where role = 'student' and status = 'pending'))
  else null end $$;

-- Only approved accounts can read or write anything in the lost and found system
drop policy booths_read on booths; create policy booths_read on booths for select to authenticated using (is_approved());
drop policy cat_read on categories; create policy cat_read on categories for select to authenticated using (is_approved());
drop policy items_read on items; create policy items_read on items for select using (is_approved() and (status in ('approved','returned') or created_by = auth.uid() or my_role() = 'admin'));
drop policy items_ins on items; create policy items_ins on items for insert with check (is_approved() and created_by = auth.uid() and ((type = 'found' and status = 'pending') or (type = 'lost' and status = 'approved')));
drop policy photos_read on item_photos; create policy photos_read on item_photos for select using (is_approved() and exists (select 1 from items i where i.id = item_id and (i.status in ('approved','returned') or i.created_by = auth.uid() or my_role() = 'admin')));
drop policy photos_ins on item_photos; create policy photos_ins on item_photos for insert with check (is_approved() and created_by = auth.uid() and exists (select 1 from items i where i.id = item_id and i.created_by = auth.uid())
  and (select count(*) from item_photos p where p.item_id = item_photos.item_id) < 5);
drop policy item_photo_files on storage.objects; create policy item_photo_files on storage.objects for select to authenticated using (is_approved() and bucket_id = 'item-photos' and exists (
  select 1 from item_photos p join items i on i.id = p.item_id where p.path = name and i.status in ('approved','returned')));
drop policy files_owner_write on storage.objects; create policy files_owner_write on storage.objects for insert to authenticated with check (is_approved() and bucket_id in ('avatars','item-photos','claim-proofs') and (storage.foldername(name))[1] = auth.uid()::text);
drop policy ann_read on announcements; create policy ann_read on announcements for select to authenticated using (is_approved());
drop policy claims_read on claims; create policy claims_read on claims for select using (is_approved() and (claimant_id = auth.uid() or is_finder(item_id) or my_role() = 'admin'));
drop policy proofs_read on claim_proofs; create policy proofs_read on claim_proofs for select using (is_approved() and exists (select 1 from claims c where c.id = claim_id and (c.claimant_id = auth.uid() or is_finder(c.item_id) or my_role() = 'admin')));
drop policy proofs_ins on claim_proofs; create policy proofs_ins on claim_proofs for insert with check (is_approved() and exists (select 1 from claims c where c.id = claim_id and c.claimant_id = auth.uid() and c.status = 'pending')
  and (select count(*) from claim_proofs p where p.claim_id = claim_proofs.claim_id) < 3);
drop policy sched_read on schedule_proposals; create policy sched_read on schedule_proposals for select using (is_approved() and exists (select 1 from claims c where c.id = claim_id and (c.claimant_id = auth.uid() or is_finder(c.item_id) or my_role() = 'admin')));
drop policy proof_finder_files on storage.objects; create policy proof_finder_files on storage.objects for select to authenticated using (is_approved() and bucket_id = 'claim-proofs' and exists (
  select 1 from claim_proofs p join claims c on c.id = p.claim_id where p.path = name and is_finder(c.item_id)));

create or replace function submit_claim(p_item uuid, p_description text, p_details text) returns uuid language plpgsql security definer set search_path=public as $$
declare it items%rowtype; me profiles%rowtype; cid uuid;
begin
  select * into me from profiles where id = auth.uid();
  if me.id is null or me.role is distinct from 'student'::user_role or me.active is not true or me.status is distinct from 'approved' then raise exception 'Only approved students can claim items'; end if;
  select * into it from items where id = p_item;
  if not found or it.type <> 'found' or it.status <> 'approved' then raise exception 'This item is not available to claim'; end if;
  if it.created_by = me.id then raise exception 'You cannot claim your own post'; end if;
  if length(trim(p_description)) < 10 or length(trim(p_details)) < 5 then raise exception 'Please describe the item and its identifying details'; end if;
  insert into claims (item_id, claimant_id, claimant_name, description, identifying_details) values (p_item, me.id, me.full_name, trim(p_description), trim(p_details)) returning id into cid;
  perform push_note(it.created_by, 'claim_submitted', 'Someone submitted a claim on "' || it.title || '". Please review it.', 'claim_new:' || cid);
  return cid;
end $$;

grant select on table public.profiles to authenticated;

grant select, insert on table public.items to authenticated;
grant select, insert, delete on table public.categories to authenticated;
grant usage, select on sequence public.categories_id_seq to authenticated;
grant select, insert on table public.item_photos to authenticated;
grant select on table public.announcements to authenticated;
grant select, update (read_at), delete on table public.notifications to authenticated;
drop policy if exists notes_del on public.notifications;
create policy notes_del on public.notifications for delete to authenticated using (user_id = auth.uid());
grant select on table public.claims to authenticated;
grant select, insert on table public.claim_proofs to authenticated;
grant select on table public.schedule_proposals to authenticated;

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if lower(coalesce(new.email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$' then
    raise exception 'Use your official @pcu.edu.ph email address';
  end if;
  if m ?| array['full_name','lrn','strand_section'] then
    if length(trim(coalesce(m->>'full_name',''))) < 2 or coalesce(m->>'lrn','') !~ '^[0-9]{12}$'
       or length(trim(coalesce(m->>'strand_section',''))) < 2 then
      raise exception 'Invalid registration details';
    end if;
  end if;
  insert into profiles (id, role, status, full_name, lrn, strand_section, email)
  values (new.id, 'student', 'pending', nullif(trim(m->>'full_name'),''), nullif(trim(m->>'lrn'),''), nullif(trim(m->>'strand_section'),''), lower(new.email));
  return new;
end
$$;

create or replace function review_registration(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t profiles%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into t from profiles where id = p_id and role = 'student' for update;
  if not found then raise exception 'Student account not found'; end if;
  if p_approve then
    if lower(coalesce(t.email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$' then
      raise exception 'Only @pcu.edu.ph student accounts can be approved';
    end if;
    if t.status = 'approved' then raise exception 'This account is already approved'; end if;
    if t.full_name is null or t.lrn is null or t.strand_section is null then raise exception 'The registration details are incomplete'; end if;
    update profiles set status = 'approved', rejection_reason = null, reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_approved', 'Congratulations! Your account has been approved. You can now access the PCU Dasmariñas Lost and Found System.', 'reg:' || gen_random_uuid());
  else
    if t.status = 'rejected' then raise exception 'This account is already rejected'; end if;
    if length(trim(coalesce(p_reason,''))) < 5 then raise exception 'Please give a reason for rejecting (at least 5 characters)'; end if;
    update profiles set status = 'rejected', rejection_reason = trim(p_reason), reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_rejected', 'Your registration request has been rejected. Please review the administrator''s reason: ' || trim(p_reason), 'reg:' || gen_random_uuid());
  end if;
end
$$;
revoke all on function review_registration(uuid, boolean, text) from public, anon;
grant execute on function review_registration(uuid, boolean, text) to authenticated;

update profiles
set status = 'rejected',
    rejection_reason = 'Use an official @pcu.edu.ph email address to register.'
where role = 'student'
  and status in ('pending', 'approved')
  and lower(coalesce(email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$';

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if lower(coalesce(new.email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$' then
    raise exception 'Use your official @pcu.edu.ph email address';
  end if;
  if m ?| array['full_name','lrn','strand_section'] then
    if length(trim(coalesce(m->>'full_name',''))) < 2
       or coalesce(m->>'full_name','') !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+|[-''’][[:alpha:]]+)*$'
       or coalesce(m->>'lrn','') !~ '^[0-9]{12}$'
       or length(trim(coalesce(m->>'strand_section',''))) < 2
       or coalesce(m->>'strand_section','') !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+)*$' then
      raise exception 'Invalid registration details';
    end if;
  end if;
  insert into profiles (id, role, status, full_name, lrn, strand_section, email)
  values (new.id, 'student', 'pending', nullif(trim(m->>'full_name'),''), nullif(trim(m->>'lrn'),''), nullif(trim(m->>'strand_section'),''), lower(new.email));
  return new;
end
$$;

create or replace function review_registration(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t profiles%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into t from profiles where id = p_id and role = 'student' for update;
  if not found then raise exception 'Student account not found'; end if;
  if p_approve then
    if lower(coalesce(t.email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$' then
      raise exception 'Only @pcu.edu.ph student accounts can be approved';
    end if;
    if t.status = 'approved' then raise exception 'This account is already approved'; end if;
    if length(trim(coalesce(t.full_name, ''))) < 2 or t.lrn is null or length(trim(coalesce(t.strand_section, ''))) < 2
       or t.full_name !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+|[-''’][[:alpha:]]+)*$'
       or t.lrn !~ '^[0-9]{12}$'
       or t.strand_section !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+)*$' then
      raise exception 'Name, LRN, or strand/section format is invalid';
    end if;
    update profiles set status = 'approved', rejection_reason = null, reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_approved', 'Congratulations! Your account has been approved. You can now access the PCU Dasmariñas Lost and Found System.', 'reg:' || gen_random_uuid());
  else
    if t.status = 'rejected' then raise exception 'This account is already rejected'; end if;
    if length(trim(coalesce(p_reason,''))) < 5 then raise exception 'Please give a reason for rejecting (at least 5 characters)'; end if;
    update profiles set status = 'rejected', rejection_reason = trim(p_reason), reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
    perform push_note(p_id, 'registration_rejected', 'Your registration request has been rejected. Please review the administrator''s reason: ' || trim(p_reason), 'reg:' || gen_random_uuid());
  end if;
end
$$;
revoke all on function review_registration(uuid, boolean, text) from public, anon;
grant execute on function review_registration(uuid, boolean, text) to authenticated;

update auth.users
set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'student_id'
where coalesce(raw_user_meta_data, '{}'::jsonb) ? 'student_id';

update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'student_id'
where coalesce(raw_app_meta_data, '{}'::jsonb) ? 'student_id';

update auth.identities
set identity_data = coalesce(identity_data, '{}'::jsonb) - 'student_id'
where coalesce(identity_data, '{}'::jsonb) ? 'student_id';

drop index if exists public.profiles_student_id_key;
alter table public.profiles drop column if exists student_id;

notify pgrst, 'reload schema';

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end
$$;

update notifications
set body = 'Account Approved! Your account has been approved by the admin. You can now access the PCU Dasmariñas Lost and Found System.'
where kind = 'registration_approved';

create or replace function review_registration(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t profiles%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into t from profiles where id = p_id and role = 'student' for update;
  if not found then raise exception 'Student account not found'; end if;

  if p_approve then
    if lower(coalesce(t.email, '')) !~ '^[^@[:space:]]+@pcu[.]edu[.]ph$' then
      raise exception 'Only @pcu.edu.ph student accounts can be approved';
    end if;
    if t.status = 'approved' then raise exception 'This account is already approved'; end if;
    if length(trim(coalesce(t.full_name, ''))) < 2 or t.lrn is null or length(trim(coalesce(t.strand_section, ''))) < 2
       or t.full_name !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+|[-''’][[:alpha:]]+)*$'
       or t.lrn !~ '^[0-9]{12}$'
       or t.strand_section !~ '^[[:alpha:]]+([[:space:]]+[[:alpha:]]+)*$' then
      raise exception 'Name, LRN, or strand/section format is invalid';
    end if;

    update profiles
    set status = 'approved',
        rejection_reason = null,
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = p_id;

    perform push_note(
      p_id,
      'registration_approved',
      'Account Approved! Your account has been approved by the admin. You can now access the PCU Dasmariñas Lost and Found System.',
      'reg:' || gen_random_uuid()
    );
  else
    if t.status = 'rejected' then raise exception 'This account is already rejected'; end if;
    if length(trim(coalesce(p_reason,''))) < 5 then raise exception 'Please give a reason for rejecting (at least 5 characters)'; end if;
    update profiles
    set status = 'rejected',
        rejection_reason = trim(p_reason),
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = p_id;
    perform push_note(
      p_id,
      'registration_rejected',
      'Your registration request has been rejected. Please review the administrator''s reason: ' || trim(p_reason),
      'reg:' || gen_random_uuid()
    );
  end if;
end
$$;

revoke all on function review_registration(uuid, boolean, text) from public, anon;
grant execute on function review_registration(uuid, boolean, text) to authenticated;

