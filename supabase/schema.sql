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
  avatar_url text not null default '',
  phone_number text not null default '',
  payment_handle text default '',
  rides_completed integer not null default 0,
  total_saved_rm numeric(10, 2) not null default 0,
  late_cancels integer not null default 0,
  unpaid_flags integer not null default 0,
  join_cooldown_until timestamptz,
  created_at timestamptz not null default now()
);

-- Safe migration for existing FairShare databases (adds onboarding & accountability columns if missing)
alter table public.profiles
  add column if not exists avatar_url text not null default '',
  add column if not exists phone_number text not null default '',
  add column if not exists late_cancels integer not null default 0,
  add column if not exists unpaid_flags integer not null default 0,
  add column if not exists join_cooldown_until timestamptz;

-- 2. Ride Lobbies (4-seater or 6-seater Grab groups)
create table if not exists public.ride_lobbies (
  id uuid primary key default gen_random_uuid(),
  short_code text unique not null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  stop_id text not null,
  direction text not null check (direction in ('to_apu', 'from_apu')),
  ride_provider text not null default 'grab'
    check (ride_provider in ('grab', 'bolt', 'indrive', 'airasia', 'maxim')),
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
  fare_screenshot_url text not null default '',
  grab_plate text default '',
  grab_car_model text default '',
  grab_eta_mins integer,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now()
);

-- Safe migration for existing FairShare databases (adds fare proof screenshot, ride provider & activity columns if missing)
alter table public.ride_lobbies
  add column if not exists fare_screenshot_url text not null default '',
  add column if not exists ride_provider text not null default 'grab',
  add column if not exists last_activity_at timestamptz not null default now();

alter table public.ride_lobbies
  drop constraint if exists ride_lobbies_ride_provider_check;
alter table public.ride_lobbies
  add constraint ride_lobbies_ride_provider_check
    check (ride_provider in ('grab', 'bolt', 'indrive', 'airasia', 'maxim'));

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
  payment_receipt_url text not null default '',
  unpaid_flagged boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (lobby_id, user_id)
);

-- Safe migration for existing FairShare databases (adds payment receipt & unpaid flag columns if missing)
alter table public.ride_participants
  add column if not exists payment_receipt_url text not null default '',
  add column if not exists unpaid_flagged boolean not null default false;

create index if not exists idx_ride_participants_lobby
  on public.ride_participants (lobby_id);

-- Prevent overbooking, enforce ladies-only preference, late-cancel cooldown & unpaid accountability atomically
create or replace function public.enforce_lobby_join_rules()
returns trigger
language plpgsql
security definer
as $$
declare
  v_lobby public.ride_lobbies%rowtype;
  v_seat_count integer;
  v_profile record;
  v_mins_left integer;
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

  select gender, unpaid_flags, join_cooldown_until into v_profile
  from public.profiles
  where id = new.user_id;

  if not new.is_host then
    if coalesce(v_profile.unpaid_flags, 0) > 0 then
      raise exception 'Your account has an unresolved unpaid fare report. Settle your previous split to join new rides.';
    end if;

    if v_profile.join_cooldown_until is not null and v_profile.join_cooldown_until > now() then
      v_mins_left := greatest(1, ceil(extract(epoch from (v_profile.join_cooldown_until - now())) / 60.0)::integer);
      raise exception 'You are on a %-min cooldown after a late cancellation. Please wait before joining another ride.', v_mins_left;
    end if;
  end if;

  select count(*) into v_seat_count
  from public.ride_participants
  where lobby_id = new.lobby_id;

  if v_seat_count >= v_lobby.max_seats then
    raise exception 'This ride lobby is already full (%/% seats)', v_seat_count, v_lobby.max_seats;
  end if;

  if v_lobby.gender_preference = 'ladies_only' then
    if v_profile.gender is distinct from 'female' then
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

-- 6. Live Crowdsourced Verified Fare Quotes (Grab, Bolt, inDrive, AirAsia Move, Maxim)
create table if not exists public.fare_quotes (
  id uuid primary key default gen_random_uuid(),
  stop_id text not null,
  direction text not null check (direction in ('to_apu', 'from_apu')),
  ride_provider text not null
    check (ride_provider in ('grab', 'bolt', 'indrive', 'airasia', 'maxim')),
  vehicle_type text not null default 'grab_4'
    check (vehicle_type in ('grab_4', 'grab_6')),
  fare_rm numeric(6, 2) not null check (fare_rm > 0 and fare_rm <= 300),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reporter_name text not null default 'APU Student',
  created_at timestamptz not null default now()
);

alter table public.fare_quotes
  drop constraint if exists fare_quotes_ride_provider_check;
alter table public.fare_quotes
  add constraint fare_quotes_ride_provider_check
    check (ride_provider in ('grab', 'bolt', 'indrive', 'airasia', 'maxim'));

create index if not exists idx_fare_quotes_lookup
  on public.fare_quotes (stop_id, direction, created_at desc);

-- ============================================================================
-- Table Grants (required for Supabase authenticated role alongside RLS)
-- ============================================================================

grant usage on schema public to anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.ride_lobbies to authenticated;
grant select, insert, update, delete on public.ride_participants to authenticated;
grant select, insert on public.ride_messages to authenticated;
grant select, insert on public.stop_reports to authenticated;
grant select, insert on public.fare_quotes to authenticated;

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
alter table public.fare_quotes enable row level security;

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

-- Live Fare Quotes
drop policy if exists "Authenticated users can read fare quotes" on public.fare_quotes;
create policy "Authenticated users can read fare quotes"
  on public.fare_quotes for select
  to authenticated
  using (true);

drop policy if exists "Authenticated users can post fare quotes" on public.fare_quotes;
create policy "Authenticated users can post fare quotes"
  on public.fare_quotes for insert
  to authenticated
  with check (auth.uid() = user_id);

-- ============================================================================
-- Public Anonymized Fare Averages RPC (used by homepage fare calculator)
-- ============================================================================

create or replace function public.get_public_stop_fare_stats()
returns table (
  stop_id text,
  vehicle_type text,
  ride_count bigint,
  avg_fare_rm numeric
)
language sql
security definer
set search_path = public
as $$
  select
    stop_id,
    vehicle_type,
    count(*)::bigint as ride_count,
    round(avg(coalesce(actual_fare_rm, estimated_fare_rm) + coalesce(toll_rm, 0)), 2) as avg_fare_rm
  from public.ride_lobbies
  where status <> 'cancelled'
  group by stop_id, vehicle_type;
$$;

grant execute on function public.get_public_stop_fare_stats() to anon, authenticated;

-- Public Anonymized Open Lobbies RPC (most recent unoccupied rides with initials only)
create or replace function public.get_public_open_lobbies()
returns table (
  short_code text,
  stop_id text,
  direction text,
  max_seats integer,
  seats_filled bigint,
  departure_label text,
  meeting_point text,
  rider_initials text[],
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    l.short_code,
    l.stop_id,
    l.direction,
    l.max_seats,
    count(rp.id)::bigint as seats_filled,
    l.departure_label,
    l.meeting_point,
    coalesce(
      array_agg(
        upper(
          left(split_part(trim(p.full_name), ' ', 1), 1) ||
          coalesce(nullif(left(split_part(trim(p.full_name), ' ', 2), 1), ''), substring(trim(p.full_name), 2, 1))
        )
        order by rp.joined_at asc
      ) filter (where p.full_name is not null),
      array[]::text[]
    ) as rider_initials,
    l.created_at
  from public.ride_lobbies l
  left join public.ride_participants rp on rp.lobby_id = l.id
  left join public.profiles p on p.id = rp.user_id
  where l.status in ('open', 'ready')
  group by l.id
  having count(rp.id) < l.max_seats
  order by l.created_at desc
  limit 20;
$$;

grant execute on function public.get_public_open_lobbies() to anon, authenticated;

-- ============================================================================
-- Atomic Leave Lobby RPC (seat lock after booking + late-cancel cooldown + host transfer)
-- ============================================================================

create or replace function public.leave_ride_lobby(p_lobby_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lobby public.ride_lobbies%rowtype;
  v_leaving_part public.ride_participants%rowtype;
  v_leaving_name text;
  v_next_participant record;
  v_remaining_count integer;
  v_is_late_cancel boolean := false;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_lobby
  from public.ride_lobbies
  where id = p_lobby_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Lock co-riders once ride is already booked/on the way to prevent flaking
  if v_lobby.status in ('booked', 'on_the_way') and v_lobby.host_id <> v_uid then
    raise exception 'Ride is already booked — your seat is locked. Message the host in lobby chat if you have an emergency.';
  end if;

  select * into v_leaving_part
  from public.ride_participants
  where lobby_id = p_lobby_id and user_id = v_uid;

  select full_name into v_leaving_name
  from public.profiles
  where id = v_uid;
  v_leaving_name := coalesce(nullif(trim(v_leaving_name), ''), 'A rider');

  delete from public.ride_participants
  where lobby_id = p_lobby_id and user_id = v_uid;

  select rp.id, rp.user_id, coalesce(nullif(trim(p.full_name), ''), 'APU Student') as full_name
  into v_next_participant
  from public.ride_participants rp
  left join public.profiles p on p.id = rp.user_id
  where rp.lobby_id = p_lobby_id
  order by rp.joined_at asc
  limit 1;

  select count(*) into v_remaining_count
  from public.ride_participants
  where lobby_id = p_lobby_id;

  if v_remaining_count = 0 then
    update public.ride_lobbies
    set status = 'cancelled'
    where id = p_lobby_id;

    return jsonb_build_object('outcome', 'cancelled', 'late_cancel', false);
  end if;

  -- Leaving after marking Ready while co-riders are waiting triggers a 15-min cooldown
  if coalesce(v_leaving_part.is_ready, false) and v_lobby.status in ('open', 'ready') then
    v_is_late_cancel := true;
    update public.profiles
    set
      late_cancels = coalesce(late_cancels, 0) + 1,
      join_cooldown_until = now() + interval '15 minutes'
    where id = v_uid;
  end if;

  if v_lobby.host_id = v_uid then
    update public.ride_participants
    set is_host = true, is_ready = true, has_paid = true
    where id = v_next_participant.id;

    update public.ride_lobbies
    set
      host_id = v_next_participant.user_id,
      status = case
        when status = 'ready' and v_remaining_count < max_seats then 'open'
        else status
      end
    where id = p_lobby_id;

    insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
    values (
      p_lobby_id,
      null,
      'FairShare',
      v_leaving_name || ' left the lobby. ' || v_next_participant.full_name || ' is now the new lobby host.',
      true
    );

    return jsonb_build_object(
      'outcome', 'transferred',
      'new_host_id', v_next_participant.user_id,
      'new_host_name', v_next_participant.full_name,
      'late_cancel', v_is_late_cancel
    );
  end if;

  if v_lobby.status = 'ready' and v_remaining_count < v_lobby.max_seats then
    update public.ride_lobbies
    set status = 'open'
    where id = p_lobby_id;
  end if;

  insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
  values (
    p_lobby_id,
    null,
    'FairShare',
    case
      when v_is_late_cancel then v_leaving_name || ' left after marking Ready (15-min cooldown applied).'
      else v_leaving_name || ' left the lobby.'
    end,
    true
  );

  return jsonb_build_object('outcome', 'left', 'late_cancel', v_is_late_cancel);
end;
$$;

grant execute on function public.leave_ride_lobby(uuid) to authenticated;

-- ============================================================================
-- Anti-Flaking & Payment Accountability RPCs
-- ============================================================================

-- Host removes an unresponsive co-rider before booking
create or replace function public.remove_ride_participant(
  p_lobby_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lobby public.ride_lobbies%rowtype;
  v_host_name text;
  v_target_name text;
  v_remaining_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_lobby
  from public.ride_lobbies
  where id = p_lobby_id
  for update;

  if not found then
    raise exception 'Lobby not found';
  end if;
  if v_lobby.host_id <> v_uid then
    raise exception 'Only the lobby host can remove a rider';
  end if;
  if p_target_user_id = v_uid then
    raise exception 'Host cannot remove themselves';
  end if;
  if v_lobby.status not in ('open', 'ready') then
    raise exception 'Cannot remove riders after the ride has been booked';
  end if;

  select coalesce(split_part(trim(full_name), ' ', 1), 'Host') into v_host_name
  from public.profiles where id = v_uid;
  select coalesce(split_part(trim(full_name), ' ', 1), 'A rider') into v_target_name
  from public.profiles where id = p_target_user_id;

  delete from public.ride_participants
  where lobby_id = p_lobby_id and user_id = p_target_user_id and is_host = false;

  select count(*) into v_remaining_count
  from public.ride_participants
  where lobby_id = p_lobby_id;

  if v_lobby.status = 'ready' and v_remaining_count < v_lobby.max_seats then
    update public.ride_lobbies set status = 'open' where id = p_lobby_id;
  end if;

  insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
  values (
    p_lobby_id,
    null,
    'FairShare',
    v_host_name || ' removed ' || v_target_name || ' from the lobby before booking.',
    true
  );
end;
$$;

grant execute on function public.remove_ride_participant(uuid, uuid) to authenticated;

-- Host flags a co-rider who did not pay their share (restricts joining new rides until settled)
create or replace function public.flag_unpaid_participant(
  p_lobby_id uuid,
  p_target_user_id uuid,
  p_amount_rm numeric default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lobby public.ride_lobbies%rowtype;
  v_part public.ride_participants%rowtype;
  v_host_name text;
  v_target_name text;
  v_amt text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_lobby from public.ride_lobbies where id = p_lobby_id;
  if not found or v_lobby.host_id <> v_uid then
    raise exception 'Only the lobby host can report an unpaid share';
  end if;
  if v_lobby.status not in ('booked', 'on_the_way', 'completed') then
    raise exception 'Unpaid shares can only be flagged once the ride is booked';
  end if;

  select * into v_part
  from public.ride_participants
  where lobby_id = p_lobby_id and user_id = p_target_user_id and is_host = false
  for update;

  if not found then
    raise exception 'Co-rider not found in this lobby';
  end if;
  if v_part.has_paid then
    raise exception 'This rider is already marked as Paid';
  end if;

  if not coalesce(v_part.unpaid_flagged, false) then
    update public.ride_participants
    set unpaid_flagged = true
    where id = v_part.id;

    update public.profiles
    set unpaid_flags = coalesce(unpaid_flags, 0) + 1
    where id = p_target_user_id;
  end if;

  select coalesce(split_part(trim(full_name), ' ', 1), 'Host') into v_host_name
  from public.profiles where id = v_uid;
  select coalesce(split_part(trim(full_name), ' ', 1), 'A rider') into v_target_name
  from public.profiles where id = p_target_user_id;

  v_amt := case
    when p_amount_rm is not null then ' (RM ' || trim(to_char(p_amount_rm, 'FM9990.00')) || ')'
    else ''
  end;

  insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
  values (
    p_lobby_id,
    null,
    'FairShare',
    v_host_name || ' reported ' || v_target_name || '''s share' || v_amt || ' as unpaid. Upload a verified receipt to clear this flag.',
    true
  );
end;
$$;

grant execute on function public.flag_unpaid_participant(uuid, uuid, numeric) to authenticated;

-- Host directly confirms payment received & clears any unpaid flag for that ride
create or replace function public.confirm_rider_paid(
  p_lobby_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lobby public.ride_lobbies%rowtype;
  v_part public.ride_participants%rowtype;
  v_host_name text;
  v_target_name text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_lobby from public.ride_lobbies where id = p_lobby_id;
  if not found or v_lobby.host_id <> v_uid then
    raise exception 'Only the lobby host can confirm direct payment';
  end if;

  select * into v_part
  from public.ride_participants
  where lobby_id = p_lobby_id and user_id = p_target_user_id
  for update;

  if not found then
    raise exception 'Participant not found';
  end if;

  if coalesce(v_part.unpaid_flagged, false) then
    update public.profiles
    set unpaid_flags = greatest(0, coalesce(unpaid_flags, 0) - 1)
    where id = p_target_user_id;
  end if;

  update public.ride_participants
  set has_paid = true, unpaid_flagged = false
  where id = v_part.id;

  select coalesce(split_part(trim(full_name), ' ', 1), 'Host') into v_host_name
  from public.profiles where id = v_uid;
  select coalesce(split_part(trim(full_name), ' ', 1), 'A rider') into v_target_name
  from public.profiles where id = p_target_user_id;

  insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
  values (
    p_lobby_id,
    null,
    'FairShare',
    v_host_name || ' confirmed ' || v_target_name || '''s payment.',
    true
  );
end;
$$;

grant execute on function public.confirm_rider_paid(uuid, uuid) to authenticated;

-- Auto-clear an unpaid flag once the rider uploads a verified payment receipt
create or replace function public.resolve_rider_unpaid_flag(
  p_lobby_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lobby public.ride_lobbies%rowtype;
  v_part public.ride_participants%rowtype;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_lobby from public.ride_lobbies where id = p_lobby_id;
  if not found then return; end if;

  if v_uid <> p_target_user_id and v_uid <> v_lobby.host_id then
    raise exception 'Not authorized';
  end if;

  select * into v_part
  from public.ride_participants
  where lobby_id = p_lobby_id and user_id = p_target_user_id
  for update;

  if found and v_part.has_paid and coalesce(v_part.unpaid_flagged, false) then
    update public.ride_participants set unpaid_flagged = false where id = v_part.id;
    update public.profiles
    set unpaid_flags = greatest(0, coalesce(unpaid_flags, 0) - 1)
    where id = p_target_user_id;
  end if;
end;
$$;

grant execute on function public.resolve_rider_unpaid_flag(uuid, uuid) to authenticated;

-- ============================================================================
-- Participant-Safe Fare / Booking Screenshot Update RPC
-- Lets ANY joined rider (host or co-rider) upload a fresh verified fare
-- screenshot to update the live lobby fare, provider, and proof image.
-- ============================================================================

create or replace function public.update_lobby_fare_proof(
  p_lobby_id uuid,
  p_fare_screenshot_url text,
  p_actual_fare_rm numeric default null,
  p_ride_provider text default null,
  p_grab_plate text default null,
  p_grab_car_model text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_user_name text;
  v_lobby record;
  v_msg text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1 from public.ride_participants
    where lobby_id = p_lobby_id and user_id = v_user_id
  ) then
    raise exception 'Only riders in this lobby can update the fare screenshot';
  end if;

  select * into v_lobby from public.ride_lobbies where id = p_lobby_id;
  if not found or v_lobby.status in ('completed', 'cancelled') then
    raise exception 'Lobby is no longer active';
  end if;

  select coalesce(full_name, 'A rider') into v_user_name
  from public.profiles where id = v_user_id;

  update public.ride_lobbies
  set
    fare_screenshot_url = coalesce(nullif(p_fare_screenshot_url, ''), fare_screenshot_url),
    actual_fare_rm = coalesce(p_actual_fare_rm, actual_fare_rm),
    ride_provider = case
      when p_ride_provider in ('grab', 'bolt', 'indrive', 'airasia', 'maxim') then p_ride_provider
      else ride_provider
    end,
    grab_plate = coalesce(nullif(trim(p_grab_plate), ''), grab_plate),
    grab_car_model = coalesce(nullif(trim(p_grab_car_model), ''), grab_car_model),
    last_activity_at = now()
  where id = p_lobby_id;

  v_msg := v_user_name || ' updated the verified fare screenshot';
  if p_actual_fare_rm is not null then
    v_msg := v_msg || ' (RM ' || trim(to_char(p_actual_fare_rm, 'FM9990.00')) || ')';
  end if;
  if p_grab_plate is not null and trim(p_grab_plate) <> '' then
    v_msg := v_msg || ' · Plate ' || upper(trim(p_grab_plate));
  end if;

  insert into public.ride_messages (lobby_id, user_id, sender_name, body, is_system)
  values (p_lobby_id, null, 'FairShare', v_msg || '.', true);
end;
$$;

grant execute on function public.update_lobby_fare_proof(uuid, text, numeric, text, text, text) to authenticated;

-- ============================================================================
-- Enable Supabase Realtime on Live Tables
-- ============================================================================

alter publication supabase_realtime add table public.ride_lobbies;
alter publication supabase_realtime add table public.ride_participants;
alter publication supabase_realtime add table public.ride_messages;
alter publication supabase_realtime add table public.stop_reports;
alter publication supabase_realtime add table public.fare_quotes;
