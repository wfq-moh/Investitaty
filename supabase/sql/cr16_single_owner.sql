-- ═══════════════════════════════════════════════════════════════════════════
-- CR-16 part 5: exactly one Owner, and only the Prince can change it, from the
-- Supabase SQL Editor.
--
-- RUN THIS FIRST, before cr16_users_lockdown.sql. It is safe to run while the
-- app is still in legacy mode: it closes the "make myself Owner" hole for the
-- public (anon) key and for the Edge Function's service key right away.
--
-- Run it in: Supabase dashboard → SQL Editor → New query → paste → Run.
-- If the check in step 1 fails, NOTHING is changed (the whole script is one
-- transaction) and the error says why.
-- ═══════════════════════════════════════════════════════════════════════════

-- 0) BEFORE: who is Owner today (copy the result into the report).
select email, role, status
from public.users
where lower(coalesce(role, '')) = 'owner';

begin;

-- 1) CHECK: exactly one Owner row, and it is the Prince's account.
--    If the Prince's email ever changes, change it here before running.
do $$
declare
  expected_owner constant text := 'wafique22@gmail.com';
  owner_count int;
  owner_email text;
begin
  select count(*), min(lower(email))
    into owner_count, owner_email
  from public.users
  where lower(coalesce(role, '')) = 'owner';

  if owner_count = 0 then
    raise exception 'CR-16: no Owner row found. Set the Prince''s row to role Owner first, then run this again.';
  elsif owner_count > 1 then
    raise exception 'CR-16: % Owner rows found. Keep only the Prince as Owner (set the others to Member), then run this again.', owner_count;
  elsif owner_email <> expected_owner then
    raise exception 'CR-16: the Owner row is % but the Prince is %. Fix the Owner row, then run this again.', owner_email, expected_owner;
  end if;
end $$;

-- 2) ONE OWNER: the table itself refuses a second Owner row, whatever the letter case.
create unique index if not exists users_single_owner
  on public.users ((true))
  where lower(coalesce(role, '')) = 'owner';

-- 3) PROTECT THE OWNER ROW: only the SQL Editor may touch it.
--
--    How the trigger knows who is asking: it reads current_user.
--      - Supabase SQL Editor runs as the role  postgres          → allowed
--      - the app with the public key runs as   anon / authenticated → refused
--      - the users-api Edge Function runs as   service_role       → refused
--    The function is SECURITY INVOKER (the default), so current_user is the
--    caller's role, not the function owner's.
--
--    Refused for anyone except postgres:
--      - giving any row the Owner role (insert or update)
--      - changing the Owner row's role, status or email
--      - deleting the Owner row
--    Still allowed for everyone who could already do it: the Owner's name and
--    last login, which the app updates on every sign-in.
create or replace function public.cr16_protect_owner_row()
returns trigger
language plpgsql
security invoker
as $$
declare
  is_sql_editor constant boolean := current_user = 'postgres';
  old_is_owner boolean := tg_op in ('UPDATE', 'DELETE') and lower(coalesce(old.role, '')) = 'owner';
  new_is_owner boolean := tg_op in ('INSERT', 'UPDATE') and lower(coalesce(new.role, '')) = 'owner';
begin
  if is_sql_editor then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' and new_is_owner then
    raise exception 'CR-16: the Owner role can only be given from the Supabase SQL Editor.' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if new_is_owner and not old_is_owner then
      raise exception 'CR-16: the Owner role can only be given from the Supabase SQL Editor.' using errcode = '42501';
    end if;
    if old_is_owner and (
         new.role   is distinct from old.role
      or new.status is distinct from old.status
      or new.email  is distinct from old.email
    ) then
      raise exception 'CR-16: the Owner account can only be changed from the Supabase SQL Editor.' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'DELETE' and old_is_owner then
    raise exception 'CR-16: the Owner account can only be deleted from the Supabase SQL Editor.' using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists cr16_protect_owner_row on public.users;
create trigger cr16_protect_owner_row
  before insert or update or delete on public.users
  for each row execute function public.cr16_protect_owner_row();

commit;

-- 4) AFTER: should show one index and one trigger.
select indexname from pg_indexes
where schemaname = 'public' and tablename = 'users' and indexname = 'users_single_owner';

select tgname from pg_trigger
where tgrelid = 'public.users'::regclass and tgname = 'cr16_protect_owner_row';

-- ═══════════════════════════════════════════════════════════════════════════
-- TEST (optional, changes nothing): pretend to be the Edge Function and try to
-- block the Owner. Expected result: the error
--   "CR-16: the Owner account can only be changed from the Supabase SQL Editor."
-- Run these 4 lines on their own, in a new query:
-- ═══════════════════════════════════════════════════════════════════════════
-- begin;
-- set local role service_role;
-- update public.users set status = 'blocked' where lower(role) = 'owner';
-- rollback;

-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK (only if something goes wrong):
-- ═══════════════════════════════════════════════════════════════════════════
-- drop trigger if exists cr16_protect_owner_row on public.users;
-- drop function if exists public.cr16_protect_owner_row();
-- drop index if exists public.users_single_owner;
