# PCU Dasmariñas Lost & Found

A React and Supabase web app for student registration, lost-and-found posts, and staff review.

## Styling

The interface uses regular CSS in `src/index.css`; Tailwind CSS is not required.

## Requirements

- Node.js 20.19+ or 22.12+
- A Supabase project

## Local setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Copy `.env.example` to `.env` and set your Supabase project URL and anon/publishable key:

   ```env
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key
   ```

   Use only a public anon/publishable key in the browser app. Never put a Supabase `service_role` key in a `VITE_` variable.

3. In the Supabase SQL Editor, run these files in order on a new, empty project:

   1. `supabase/setup/schema.sql`
   2. `supabase/setup/claims.sql`
   3. `supabase/setup/accounts.sql`
   4. `supabase/setup/lost_found.sql`
   5. `supabase/setup/claims_workflow_completion.sql`
   6. `supabase/setup/delete_rejected_students.sql`

   Do not run them on a project that already has data or applied database changes.

4. Start the student site:

   ```sh
   npm run dev
   ```

   Open `http://localhost:5173`.

5. Start the staff site in a second terminal:

   ```sh
   npm run dev:admin
   ```

   Open `http://localhost:5174`. The admin build uses Vite's `admin` mode; both sites use the same Supabase URL and public key.

   For password recovery during local development, add `http://localhost:5173/reset-password` and `http://localhost:5174/reset-password` to Supabase's allowed redirect URLs.

## Staff accounts

Students must register with an `@pcu.edu.ph` email address. Their profile is created as pending and an administrator reviews it in **Students**. Staff roles must be assigned in Supabase by an authorized project administrator; never grant staff access from the browser.

Create the staff user in Supabase Authentication, then assign its profile role and approved status in the SQL Editor. Replace the email below with the exact staff account email:

```sql
update public.profiles
set role = 'admin', status = 'approved', active = true
where id = (
  select id from auth.users
  where lower(email) = lower('replace-with-staff-email')
);
```

Student registration collects a 12-digit numeric LRN, a name containing letters (spaces, hyphens, and apostrophes are allowed), and a strand/section containing letters and spaces only. It does not collect a separate Student ID number.

For admin approval to be the only student access gate, open Supabase **Authentication → Sign In / Providers** and turn off **Confirm email**. The app and its database policies allow access only to active profiles with an approved status. With email confirmation disabled, administrators must verify student details during approval.

## Student approval access

After an administrator approves a student, the app updates the student's profile and creates an in-app notification. If the student is already signed in and waiting for approval, Supabase Realtime (with polling as a fallback) updates their session profile and redirects them to the dashboard. No email is sent. The database logic is in `supabase/setup/accounts.sql`.

## Production builds

```sh
npm run build
npm run build:admin
```

The student build outputs to `dist/`; the staff build outputs to `dist-admin/` so the builds do not overwrite each other. `vercel.json` rewrites application routes to `index.html` for client-side routing. For a separate staff deployment, set its build command to `npm run build:admin` and output directory to `dist-admin`; the student deployment uses `npm run build` and `dist`.

## Deploy to Vercel

Create two Vercel projects from this repository:

| Site | Build command | Output directory |
| --- | --- | --- |
| Student | `npm run build` | `dist` |
| Staff | `npm run build:admin` | `dist-admin` |

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the environment settings for both projects. In Supabase, open **Authentication → URL Configuration** and set the production student URL as the Site URL; add each deployed site's `/reset-password` URL to the allowed redirect URLs. Keep the Supabase service-role key out of Vercel's `VITE_` variables.

After deployment, test student registration, administrator approval, and both login pages using the production URLs.

## Rejected student deletion

The staff **Students** page can permanently delete rejected student accounts, their related posts and claims, and associated files. Apply `supabase/setup/delete_rejected_students.sql` to an existing project; it also adds missing nullable handover confirmation columns on older schemas. Then deploy the secure Supabase function:

```sh
supabase functions deploy delete-rejected-student --no-verify-jwt
```

The function uses Supabase's server-side `SUPABASE_SERVICE_ROLE_KEY`; never expose that key in a `VITE_` variable.
The function validates the bearer token with Supabase Auth and checks for an active administrator itself. Keep **Verify JWT with legacy secret** disabled in the function settings; the CLI flag above preserves that configuration.

## Ownership claims

Students can submit a claim from an eligible found-item detail page and track its decision in **My claims**. Administrators review claims in **Claims**, set a pickup time after approval, and record the release at or after the scheduled time. Approving one claim automatically rejects and notifies other pending claims for the same item.

For an existing project that has already applied `supabase/setup/lost_found.sql`, apply `supabase/setup/claims_workflow_completion.sql` once. To make rejection possible without a decision note on an already configured project, apply `supabase/setup/claim_decision_note_optional.sql`. Apply `supabase/setup/delete_rejected_students.sql` as well if rejected-student deletion has not been configured.

## Lost-and-found workflow

- Students submit found-item reports with at least one photo and required item name, category, description, location, and date/time found. Reports remain private while an administrator reviews them.
- Admin-created found-item posts skip student approval; after a photo is attached, the system records receipt by the admin and publishes the listing.
- After approval, the reporter submits when they can bring the item to the Lost and Found Office (LFO). An administrator confirms the turnover schedule and then records physical receipt before publishing the listing.
- Rejecting a found report requires a reason and restricts that student from submitting another found-item report for 24 hours. The database enforces the expiration automatically; lost-item reports are unaffected.
- The database records an audit history of found-item reports, handovers, and release. It is not currently displayed in the staff interface.
- Exact-match notifications compare category, title, color, and description after case-folding and whitespace normalization. Date and location are not compared. A match notification includes the found item photo, description, and a link to the listing.

The database setup files include the LFO handover workflow, transaction history, item-photo policies, admin-created found-item publishing, and deletion of students' pending found-item reports. Existing projects should apply only the incremental migrations described above, not rerun the new-project setup files.

For an existing project that already has the base schema and lost-and-found workflow, apply `supabase/setup/category_actions.sql` and `supabase/setup/found_post_deletion.sql` to enable category and pending found-post deletion. The found-post migration creates the restricted transaction-history table if it is missing from an older project. Apply `supabase/setup/admin_found_item_publishing.sql` so administrator-found posts publish automatically after a photo is attached. Apply `supabase/setup/notification_actions.sql` for user-scoped notification deletion. Rejected-student deletion requires `supabase/setup/delete_rejected_students.sql` and deploying the `delete-rejected-student` Edge Function as described above. New projects receive these database policies and functions through the setup SQL files.
