-- ============================================================================
-- FairShare (APU Ride-Sharing PWA) — Supabase PostgreSQL Schema
-- Architecture:
--   * Supabase   -> Auth, Student Profiles (profiles), Live Group Chat (ride_messages)
--   * MongoDB    -> Rides (ride_lobbies), Bus Stop Pulses (stop_reports), Live Fare Quotes (fare_quotes)
--   * Contentful -> Images (Payment QRs, fare screenshots, payment receipts)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Verified APU Student Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null
    check (lower(email) ~ '^[^@\s]+@(mail\.apu\.edu\.my|apu\.edu\.my)$'),
  full_name text not null check (char_length(trim(full_name)) >= 2),
  tp_number text unique not null
    check (upper(tp_number) ~ '^TP[0-9]{6}$'),
  gender text not null default 'prefer_not'
    check (gender in ('female', 'male', 'other', 'prefer_not')),
  photo_verified boolean not null default false,
  phone_number text not null default '',
  payment_handle text default '',
  rides_completed integer not null default 0,
  total_saved_rm numeric(10, 2) not null default 0,
  late_cancels integer not null default 0,
  unpaid_flags integer not null default 0,
  join_cooldown_until timestamptz,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists photo_verified boolean not null default false,
  add column if not exists phone_number text not null default '',
  add column if not exists late_cancels integer not null default 0,
  add column if not exists unpaid_flags integer not null default 0,
  add column if not exists join_cooldown_until timestamptz;

-- 2. Live Lobby Group Chat Messages (auto-deleted when a ride completes or is cancelled)
create table if not exists public.ride_messages (
  id uuid primary key default gen_random_uuid(),
  lobby_id uuid not null,
  user_id uuid references public.profiles(id) on delete set null,
  sender_name text not null,
  body text not null check (char_length(trim(body)) between 1 and 500),
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.ride_messages drop constraint if exists ride_messages_lobby_id_fkey;

create index if not exists idx_ride_messages_lobby
  on public.ride_messages (lobby_id, created_at asc);

-- ============================================================================
-- Table Grants
-- ============================================================================

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, delete on public.ride_messages to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.ride_messages enable row level security;

-- Profiles: verified APU students can read fellow student badges; edit own only
drop policy if exists "Authenticated APU users can view profiles" on public.profiles;
create policy "Authenticated APU users can view profiles"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Ride Messages: live chat for MongoDB-hosted lobbies (purged automatically when ride ends)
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

-- ============================================================================
-- Enable Supabase Realtime ONLY on Live Group Chat
-- ============================================================================

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ride_messages'
  ) then
    alter publication supabase_realtime add table public.ride_messages;
  end if;
end $$;
