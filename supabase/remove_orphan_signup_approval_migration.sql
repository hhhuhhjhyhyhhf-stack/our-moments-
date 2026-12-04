-- Remove an obsolete signup approval trigger that references a table that is not
-- part of this invitation-only app. It can prevent every new auth user from
-- being created, even when the valid invitation trigger succeeds.
drop trigger if exists on_auth_user_signup_approval on auth.users;
drop function if exists public.handle_new_signup_approval();
