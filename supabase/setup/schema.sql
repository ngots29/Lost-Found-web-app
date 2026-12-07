-- Core schema and base policies

-- PCU Dasmariñas Lost and Found: schema (run in Supabase SQL editor)
create type user_role as enum ('student','admin','security');
create type post_type as enum ('lost','found');
create type post_status as enum ('pending','approved','rejected','returned','withdrawn');

create table student_roster (
  id uuid primary key default gen_random_uuid(),
  full_name text not null, lrn text not null unique, strand_section text not null,
  email text not null unique check (email = lower(email)), imported_at timestamptz default now());
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  role user_role not null default 'student',
  full_name text, lrn text, strand_section text, email text,
  avatar_url text, profile_completed boolean not null default false, created_at timestamptz default now());
create table booths (id smallint primary key check (id between 1 and 4), name text not null, description text, map_x numeric, map_y numeric);
insert into booths (id,name) values (1,'Security Booth 1'),(2,'Security Booth 2'),(3,'Security Booth 3'),(4,'Security Booth 4');
create table categories (id serial primary key, name text unique not null);
create table items (
  id uuid primary key default gen_random_uuid(),
  type post_type not null, status post_status not null default 'pending',
  title text not null, category_id int references categories, color text, description text not null,
  occurred_on date, place text, booth_id smallint references booths,
  rejection_reason text, created_by uuid not null references profiles default auth.uid(),
  created_at timestamptz default now(),
  check (type <> 'found' or booth_id is not null));
create table notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles on delete cascade,
  kind text not null, important boolean not null default false, body text not null, dedupe_key text not null,
  read_at timestamptz, created_at timestamptz default now(), unique (user_id, dedupe_key));

create function my_role() returns user_role language sql stable security definer set search_path=public as $$ select role from profiles where id = auth.uid() $$;

-- Only roster students may register; profile data is copied from the roster.
-- Staff accounts are created by an administrator in the Supabase dashboard (see README).
create function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare r student_roster%rowtype;
begin
  if exists (select 1 from profiles where id = new.id) then return new; end if;
  select * into r from student_roster where email = lower(new.email);
  if not found then raise exception 'Email is not listed in the student roster'; end if;
  insert into profiles (id, role, full_name, lrn, strand_section, email) values (new.id,'student',r.full_name,r.lrn,r.strand_section,r.email);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function admin_stats() returns json language sql stable security definer set search_path=public as $$
  select case when my_role()='admin' then json_build_object(
    'total',(select count(*) from items),'lost',(select count(*) from items where type='lost' and status='approved'),
    'found',(select count(*) from items where type='found' and status='approved'),
    'pending',(select count(*) from items where status='pending'),'returned',(select count(*) from items where status='returned'))
  else null end $$;

create function notify_on_publish() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status='approved' and old.status='pending' then
    insert into notifications (user_id,kind,body,dedupe_key)
    select id,'new_post','A new '||new.type||' item was posted: '||new.title,'publish:'||new.id from profiles where role='student'
    on conflict (user_id,dedupe_key) do nothing;
  end if; return new; end $$;
create trigger items_publish after update on items for each row execute function notify_on_publish();

alter table student_roster enable row level security; alter table profiles enable row level security;
alter table items enable row level security; alter table notifications enable row level security;
alter table booths enable row level security; alter table categories enable row level security;
create policy roster_admin on student_roster for all using (my_role()='admin') with check (my_role()='admin');
create policy prof_self on profiles for select using (id = auth.uid() or my_role()='admin');
create policy prof_upd on profiles for update using (id = auth.uid()) with check (id = auth.uid());
revoke update on profiles from authenticated; grant update (avatar_url, profile_completed) on profiles to authenticated;
create policy booths_read on booths for select to authenticated using (true);
create policy booths_admin on booths for all using (my_role()='admin') with check (my_role()='admin');
create policy cat_read on categories for select to authenticated using (true);
create policy cat_admin on categories for all using (my_role()='admin') with check (my_role()='admin');
create policy items_read on items for select using (status in ('approved','returned') or created_by = auth.uid() or my_role()='admin');
create policy items_ins on items for insert with check (created_by = auth.uid() and status = 'pending');
create policy items_own on items for update using (created_by = auth.uid() and status in ('pending','approved')) with check (created_by = auth.uid() and status in ('pending','withdrawn','returned'));
create policy items_admin on items for update using (my_role()='admin') with check (my_role()='admin');
create policy notes_own on notifications for select using (user_id = auth.uid());
create policy notes_upd on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into storage.buckets (id,name,public) values ('avatars','avatars',false),('item-photos','item-photos',false),('claim-proofs','claim-proofs',false) on conflict do nothing;
create policy files_owner_write on storage.objects for insert to authenticated with check (bucket_id in ('avatars','item-photos','claim-proofs') and (storage.foldername(name))[1] = auth.uid()::text);
create policy files_owner_read on storage.objects for select to authenticated using (bucket_id in ('avatars','item-photos','claim-proofs') and ((storage.foldername(name))[1] = auth.uid()::text or my_role()='admin'));

-- item details, photos, default categories, safe status changes
alter table items add column occurred_time time, add column building text, add column area text;
create table item_photos (id uuid primary key default gen_random_uuid(), item_id uuid not null references items on delete cascade,
  path text not null unique, created_by uuid not null default auth.uid() references profiles, created_at timestamptz default now());
alter table item_photos enable row level security;
create policy photos_read on item_photos for select using (exists (select 1 from items i where i.id=item_id and (i.status in ('approved','returned') or i.created_by=auth.uid() or my_role()='admin')));
create policy photos_ins on item_photos for insert with check (created_by=auth.uid() and exists (select 1 from items i where i.id=item_id and i.created_by=auth.uid())
  and (select count(*) from item_photos p where p.item_id=item_photos.item_id) < 5);
create policy item_photo_files on storage.objects for select to authenticated using (bucket_id='item-photos' and exists (
  select 1 from item_photos p join items i on i.id=p.item_id where p.path=name and i.status in ('approved','returned')));
insert into categories (name) values ('Bags'),('Electronics'),('Wallets & IDs'),('Keys'),('Clothing'),('Books & School Supplies'),('Water Bottles'),('Other') on conflict do nothing;

-- Lost posts are visible immediately; found posts wait for admin approval.
drop policy items_ins on items;
create policy items_ins on items for insert with check (created_by=auth.uid() and ((type='found' and status='pending') or (type='lost' and status='approved')));
drop policy items_own on items; -- students change status only through the functions below
create function withdraw_post(p_id uuid) returns void language sql security definer set search_path=public as
$$ update items set status='withdrawn' where id=p_id and created_by=auth.uid() and status in ('pending','approved') $$;
create function mark_returned(p_id uuid) returns void language sql security definer set search_path=public as
$$ update items set status='returned' where id=p_id and created_by=auth.uid() and status='approved' $$;

-- admin review of submitted posts
create function review_post(p_id uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path=public as $$
declare it items%rowtype;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  select * into it from items where id = p_id for update;
  if not found or it.status <> 'pending' then raise exception 'This post is not awaiting review'; end if;
  if not p_approve and length(trim(coalesce(p_reason,''))) < 5 then raise exception 'Please give a rejection reason (at least 5 characters)'; end if;
  if p_approve then
    update items set status='approved', rejection_reason=null where id=p_id; -- trigger notifies all students once
  else
    update items set status='rejected', rejection_reason=trim(p_reason) where id=p_id;
    insert into notifications (user_id,kind,important,body,dedupe_key)
    values (it.created_by,'post_rejected',true,'Your found-item post "'||it.title||'" was not approved. Reason: '||trim(p_reason),'reject:'||p_id)
    on conflict (user_id,dedupe_key) do nothing;
  end if;
end $$;
revoke all on function review_post(uuid,boolean,text) from public; grant execute on function review_post(uuid,boolean,text) to authenticated;

alter table profiles add column silent_mode boolean not null default true, add column mute_optional boolean not null default false;
grant update (silent_mode, mute_optional) on profiles to authenticated;
create table announcements (id uuid primary key default gen_random_uuid(), title text not null, body text not null,
  created_by uuid default auth.uid() references profiles, created_at timestamptz default now());
alter table announcements enable row level security;
create policy ann_read on announcements for select to authenticated using (true);
create function publish_announcement(p_title text, p_body text) returns uuid language plpgsql security definer set search_path=public as $$
declare a uuid;
begin
  if my_role() is distinct from 'admin'::user_role then raise exception 'Administrators only'; end if;
  if length(trim(p_title)) < 3 or length(trim(p_body)) < 5 then raise exception 'Add a title and a message'; end if;
  insert into announcements (title, body) values (trim(p_title), trim(p_body)) returning id into a;
  insert into notifications (user_id, kind, body, dedupe_key)
  select id, 'announcement', trim(p_title) || ': ' || trim(p_body), 'ann:' || a from profiles where role = 'student' on conflict (user_id, dedupe_key) do nothing;
  return a;
end $$;
revoke all on function publish_announcement(text,text) from public; grant execute on function publish_announcement(text,text) to authenticated;
alter publication supabase_realtime add table notifications;

