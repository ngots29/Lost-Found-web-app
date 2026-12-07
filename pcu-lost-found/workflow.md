# Lost and Found Workflow

## Found items

```mermaid
flowchart TD
    A[Student submits found-item report] --> B[Admin reviews report]
    B -->|Rejected| X[Reporter gets reason<br/>24-hour limit on new found reports]
    B -->|Approved| C[Reporter submits available time]
    C --> D[Admin confirms time or asks for another]
    D -->|Another time needed| C
    D -->|Confirmed| E[Reporter brings item to LFO]
    E --> F[Admin confirms item was received]
    F --> G[Listing appears in Browse Posts]
```

An admin may directly add an item already held by the LFO.

## Ownership claims

Students can claim an eligible found item after the LFO records receipt. Administrators review the submitted ownership details, approve or reject the claim, set a pickup time, and record the release at or after that time. Approving one claim automatically rejects other pending claims for the same item. Students can track decisions and pickup details in **My claims**.

## Lost items

Lost-item reports are visible immediately. If an LFO-held item matches a lost report by category, name, color, and description, the lost-item reporter is notified. Date and location are not used to match items.

## Important notes

- A rejected found report prevents that reporter from submitting another found report for 24 hours. The limit expires automatically; lost reports are not affected.
- The app notifies users about important report and handover updates. Admin actions are recorded in the transaction history.

## Database setup

For a new, empty Supabase project, run these SQL files in order:

1. `supabase/setup/schema.sql`
2. `supabase/setup/claims.sql`
3. `supabase/setup/accounts.sql`
4. `supabase/setup/lost_found.sql`
5. `supabase/setup/claims_workflow_completion.sql`
6. `supabase/setup/delete_rejected_students.sql`

Do not run these setup files on a database that already contains data or applied changes.
