-- ═══════════════════════════════════════════════════════════════════════════
-- CR-16: lock the public.users table so only the users-api Edge Function can
-- read or write it.
--
-- RUN THIS ONLY AFTER the app is live with VITE_USERS_API_MODE=edge and you
-- have checked that login, the users page, block/unblock, role change and
-- delete all work. Running it earlier locks every user out of the app.
--
-- Run it in: Supabase dashboard → SQL Editor → New query → paste → Run.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1) BEFORE: see how the table is protected today (copy the result into the report).
select relrowsecurity as rls_enabled
from pg_class
where oid = 'public.users'::regclass;

select policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'users';

select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'users'
  and grantee in ('anon', 'authenticated');

-- 2) LOCKDOWN: turn on RLS, drop every existing policy, remove all direct access.
--    The Edge Function uses the service_role key, which bypasses RLS, so it keeps working.
alter table public.users enable row level security;

do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'users'
  loop
    execute format('drop policy %I on public.users', p.policyname);
  end loop;
end $$;

revoke all on table public.users from anon, authenticated;

-- 3) AFTER: should show rls_enabled = true, no policies, and no grants for anon/authenticated.
select relrowsecurity as rls_enabled
from pg_class
where oid = 'public.users'::regclass;

select count(*) as policies_left
from pg_policies
where schemaname = 'public' and tablename = 'users';

select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'users'
  and grantee in ('anon', 'authenticated');

-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK (only if something goes wrong after the lockdown and you need the
-- old direct access back while you fix it). Put VITE_USERS_API_MODE back to
-- legacy as well.
-- ═══════════════════════════════════════════════════════════════════════════
-- grant select, insert, update, delete on table public.users to anon;
-- alter table public.users disable row level security;
