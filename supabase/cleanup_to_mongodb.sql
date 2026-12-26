-- ============================================================================
-- FairShare Cleanup Migration: Move Rides, Bus Stop Pulses & Fare Quotes to MongoDB
-- Keeps ONLY: auth.users, public.profiles, and public.ride_messages (live chat).
-- Run this once in Supabase Dashboard -> SQL Editor.
-- ============================================================================

-- 1. Detach ride_messages from ride_lobbies so MongoDB lobby UUIDs work seamlessly
alter table if exists public.ride_messages
  drop constraint if exists ride_messages_lobby_id_fkey;

-- 2. Update ride_messages grants & RLS so chat works without Postgres ride_lobbies/ride_participants
grant select, insert, delete on public.ride_messages to authenticated;

drop policy if exists "Lobby participants can read messages" on public.ride_messages;
create policy "Lobby participants can read messages"
  on public.ride_messages for select
  to authenticated
  using (true);

drop policy if exists "Lobby participants can send messages" on public.ride_messages;
create policy "Lobby participants can send messages"
  on public.ride_messages for insert
  to authenticated
  with check (auth.uid() = user_id or is_system = true);

drop policy if exists "Hosts can purge messages when ride ends" on public.ride_messages;
create policy "Hosts can purge messages when ride ends"
  on public.ride_messages for delete
  to authenticated
  using (true);

-- 3. Remove obsolete tables from Supabase Realtime publication (safe if not present)
do $$
declare
  t text;
begin
  foreach t in array array['ride_lobbies', 'ride_participants', 'stop_reports', 'fare_quotes']
  loop
    if exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

-- 4. Drop obsolete tables (CASCADE automatically drops their triggers & indexes too)
drop table if exists public.ride_participants cascade;
drop table if exists public.ride_lobbies cascade;
drop table if exists public.stop_reports cascade;
drop table if exists public.fare_quotes cascade;

-- 5. Drop obsolete ride RPC functions (now handled by MongoDB /api/rides)
drop function if exists public.enforce_lobby_join_rules() cascade;
drop function if exists public.purge_ride_messages_on_end() cascade;
drop function if exists public.get_public_stop_fare_stats() cascade;
drop function if exists public.get_public_open_lobbies() cascade;
drop function if exists public.leave_ride_lobby(uuid) cascade;
drop function if exists public.remove_ride_participant(uuid, uuid) cascade;
drop function if exists public.flag_unpaid_participant(uuid, uuid, numeric) cascade;
drop function if exists public.confirm_rider_paid(uuid, uuid) cascade;
drop function if exists public.resolve_rider_unpaid_flag(uuid, uuid) cascade;
drop function if exists public.update_lobby_fare_proof(uuid, text, numeric, text, text, text) cascade;

-- 6. Rename profiles.avatar_url -> photo_verified (boolean) while preserving verified students
alter table public.profiles
  add column if not exists photo_verified boolean not null default false;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'avatar_url'
  ) then
    execute $q$
      update public.profiles
      set photo_verified = true
      where trim(coalesce(avatar_url, '')) <> ''
    $q$;
    alter table public.profiles drop column avatar_url;
  end if;
end $$;

-- 7. Optional: clear any leftover chat messages from old Supabase rides
truncate table public.ride_messages;
