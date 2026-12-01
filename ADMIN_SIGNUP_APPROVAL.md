# One-time signup approval setup

## 1. Apply the database migration

Open **Supabase → SQL Editor**, run:

`supabase/signup_approval_migration.sql`

Every new account gets `pending` status. Existing accounts are left unchanged by this migration.

## 2. Administrator

The administrator is identified by:

- Email: `iberrehal39@gmail.com`
- The app must be signed in with that exact account

## 3. Database functions

- `my_signup_status()` — returns `pending`, `approved`, or `rejected` for the signed-in user
- `list_pending_signup_approvals()` — available only to the administrator
- `review_signup_approval(target_user, status, note)` — sets `approved` or `rejected`

## 4. App behavior

After Supabase sign-in or signup:

1. Call `my_signup_status()`.
2. Sign out automatically if status is `pending` or `rejected`.
3. Show a clear waiting/rejected message.
4. The admin opens `/admin/approvals` and reviews pending requests.

No email service is required for this version. Approval happens from the administrator page.
