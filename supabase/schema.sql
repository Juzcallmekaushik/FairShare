-- ============================================================================
-- FairShare (APU Grab Ride-Sharing PWA) — Supabase PostgreSQL Schema
-- Run this entire script in your Supabase Dashboard -> SQL Editor.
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
  payment_handle text default '',
  rides_completed integer not null default 0,
  total_saved_rm numeric(10, 2) not null default 0,
  created_at timestamptz not null default now()
);

-- 2. Ride Lobbies (4-seater or 6-seater Grab groups)
create table if not exists public.ride_lobbies (
  id uuid primary key default gen_random_uuid(),
  short_code text unique not null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  stop_id text not null,
  direction text not null check (direction in ('to_apu', 'from_apu')),
  vehicle_type text not null default 'grab_4'
    check (vehicle_type in ('grab_4', 'grab_6')),
  max_seats integer not null default 4 check (max_seats in (4, 6)),
  gender_preference text not null default 'any'
    check (gender_preference in ('any', 'ladies_only')),
  departure_label text not null default 'Leaving now',
  meeting_point text not null,
  status text not null default 'open'
    check (status in ('open', 'ready', 'booked', 'on_the_way', 'completed', 'cancelled')),
  estimated_fare_rm numeric(6, 2) not null default 12.00,
  actual_fare_rm numeric(6, 2),
  toll_rm numeric(6, 2) not null default 0.00,
  grab_plate text default '',
  grab_car_model text default '',
  grab_eta_mins integer,
  created_at timestamptz not null default now()
);

create index if not exists idx_ride_lobbies_active
  on public.ride_lobbies (stop_id, direction, status, created_at desc);

-- 3. Ride Participants (Seats inside each lobby)
create table if not exists public.ride_participants (
  id uuid primary key default gen_random_uuid(),
  lobby_id uuid not null references public.ride_lobbies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_host boolean not null default false,
  is_ready boolean not null default false,
  has_paid boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (lobby_id, user_id)
);

create index if not exists idx_ride_participants_lobby
  on public.ride_participants (lobby_id);

-- Prevent overbooking & enforce ladies-only preference atomically
create or replace function public.enforce_lobby_join_rules()
returns trigger
language plpgsql
security definer
as $$
declare
  v_lobby public.ride_lobbies%rowtype;
  v_seat_count integer;
  v_user_gender text;
begin
  select * into v_lobby
  from public.ride_lobbies
  where id = new.lobby_id
  for update;

  if not found then
    raise exception 'Ride lobby not found';
  end if;

  if v_lobby.status not in ('open', 'ready') then
    raise exception 'This ride is no longer accepting new riders';
  end if;

  select count(*) into v_seat_count
  from public.ride_participants
  where lobby_id = new.lobby_id;

  if v_seat_count >= v_lobby.max_seats then
    raise exception 'This Grab ride is already full (%/% seats)', v_seat_count, v_lobby.max_seats;
  end if;

  if v_lobby.gender_preference = 'ladies_only' then
    select gender into v_user_gender
    from public.profiles
    where id = new.user_id;

    if v_user_gender is distinct from 'female' then
      raise exception 'This ride lobby is restricted to Ladies Only';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_lobby_join_rules on public.ride_participants;
create trigger trg_enforce_lobby_join_rules
before insert on public.ride_participants
for each row execute function public.enforce_lobby_join_rules();

-- 4. Lobby Group Chat Messages
create table if not exists public.ride_messages (
  id uuid primary key default gen_random_uuid(),
  lobby_id uuid not null references public.ride_lobbies(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  sender_name text not null,
  body text not null check (char_length(trim(body)) between 1 and 500),
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_ride_messages_lobby
  on public.ride_messages (lobby_id, created_at asc);

-- 5. Live Bus Stop Crowd / Delay Pulse Reports
create table if not exists public.stop_reports (
  id uuid primary key default gen_random_uuid(),
  stop_id text not null,
  direction text not null check (direction in ('to_apu', 'from_apu')),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('packed', 'delayed', 'no_bus')),
  created_at timestamptz not null default now()
);

create index if not exists idx_stop_reports_recent
  on public.stop_reports (stop_id, direction, created_at desc);

-- ============================================================================
-- Table Grants (required for Supabase authenticated role alongside RLS)
-- ============================================================================

grant usage on schema public to anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.ride_lobbies to authenticated;
grant select, insert, update, delete on public.ride_participants to authenticated;
grant select, insert on public.ride_messages to authenticated;
grant select, insert on public.stop_reports to authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.ride_lobbies enable row level security;
alter table public.ride_participants enable row level security;
alter table public.ride_messages enable row level security;
alter table public.stop_reports enable row level security;

-- Profiles: verified APU users can read fellow student badges; edit own only
create policy "Authenticated APU users can view profiles"
  on public.profiles for select
  to authenticated
  using (true);

create policy "Users can create own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Ride Lobbies: readable by all authenticated students, editable by host
create policy "Authenticated users can view ride lobbies"
  on public.ride_lobbies for select
  to authenticated
  using (true);

create policy "Authenticated users can create ride lobbies"
  on public.ride_lobbies for insert
  to authenticated
  with check (auth.uid() = host_id);

create policy "Hosts can update their ride lobbies"
  on public.ride_lobbies for update
  to authenticated
  using (auth.uid() = host_id)
  with check (auth.uid() = host_id);

-- Ride Participants
create policy "Authenticated users can view ride participants"
  on public.ride_participants for select
  to authenticated
  using (true);

create policy "Users can join rides as themselves"
  on public.ride_participants for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users or lobby host can update ready/paid status"
  on public.ride_participants for update
  to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.ride_lobbies l
      where l.id = lobby_id and l.host_id = auth.uid()
    )
  );

create policy "Users can leave a ride"
  on public.ride_participants for delete
  to authenticated
  using (auth.uid() = user_id);

-- Ride Messages: only participants in the lobby can read/send messages
create policy "Lobby participants can read messages"
  on public.ride_messages for select
  to authenticated
  using (
    exists (
      select 1 from public.ride_participants p
      where p.lobby_id = ride_messages.lobby_id and p.user_id = auth.uid()
    )
  );

create policy "Lobby participants can send messages"
  on public.ride_messages for insert
  to authenticated
  with check (
    (auth.uid() = user_id or is_system = true)
    and exists (
      select 1 from public.ride_participants p
      where p.lobby_id = ride_messages.lobby_id and p.user_id = auth.uid()
    )
  );

-- Stop Reports
create policy "Authenticated users can read stop reports"
  on public.stop_reports for select
  to authenticated
  using (true);

create policy "Authenticated users can report bus status"
  on public.stop_reports for insert
  to authenticated
  with check (auth.uid() = user_id);

-- ============================================================================
-- Enable Supabase Realtime on Live Tables
-- ============================================================================

alter publication supabase_realtime add table public.ride_lobbies;
alter publication supabase_realtime add table public.ride_participants;
alter publication supabase_realtime add table public.ride_messages;
alter publication supabase_realtime add table public.stop_reports;
