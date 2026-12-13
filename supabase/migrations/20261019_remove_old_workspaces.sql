-- Remove what's left of the workspaces feature that was rolled back in July 2026 (commit
-- 15327eb removed its code, not its database objects). Nothing in the app reads any of it:
--   * four tables: workspaces, workspace_members, workspace_invites and projects (personal
--     workspaces made automatically at each sign-up, two test projects, one expired invite);
--   * their policies, the two functions those policies call (is_workspace_member and
--     workspace_role) and accept_invite: all SECURITY DEFINER and callable by anyone through
--     Supabase's API, which the security advisor warns about;
--   * the role type they share.
--
-- The sign-up trigger that filled these tables (on_auth_user_created on auth.users) can only be
-- dropped by the owner of auth.users, Supabase's auth role. So its function is emptied first:
-- sign-ups keep working, never touch the dropped tables, and the function no longer runs with
-- its owner's rights.
do $do$
begin
  if to_regprocedure('public.handle_new_user()') is not null then
    create or replace function public.handle_new_user()
    returns trigger
    language plpgsql
    security invoker
    set search_path = ''
    as $fn$
    begin
      return new;
    end;
    $fn$;
  end if;
end;
$do$;

drop table if exists public.projects, public.workspace_invites, public.workspace_members, public.workspaces;

drop function if exists public.accept_invite(uuid);
drop function if exists public.is_workspace_member(uuid);
drop function if exists public.workspace_role(uuid);

drop type if exists public.workspace_role;
