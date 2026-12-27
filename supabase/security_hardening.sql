-- ============================================================================
-- FairShare — Supabase Anti-Bypass & Integrity Hardening
-- Run once in Supabase SQL Editor (idempotent / safe to re-run).
-- Prevents direct REST API tampering with student identity, cooldowns,
-- unpaid flags, late cancels, and spoofed chat messages.
-- ============================================================================

-- 1. Enforce APU email match on profile creation (blocks spoofing auth email)
drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile"
  on public.profiles for insert
  to authenticated
  with check (
    auth.uid() = id
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and lower(email) ~ '^[a-z0-9._%+-]+@(mail\.)?apu\.edu\.my$'
  );

-- 2. Trigger preventing authenticated users from tampering with immutable
--    identity fields or clearing their own penalties / cooldowns via REST API.
create or replace function public.protect_profile_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  -- Allow backend service_role full administrative updates
  if jwt_role = 'service_role' then
    return new;
  end if;

  -- Immutable identity fields cannot be forged after signup
  if lower(new.email) is distinct from lower(old.email) then
    raise exception 'Email cannot be changed.';
  end if;
  if upper(new.tp_number) is distinct from upper(old.tp_number) then
    raise exception 'TP number cannot be changed.';
  end if;

  -- Students cannot erase their own unpaid_flags, late_cancels, or active cooldowns
  if coalesce(new.unpaid_flags, 0) < coalesce(old.unpaid_flags, 0) then
    raise exception 'Unpaid flags cannot be cleared directly.';
  end if;
  if coalesce(new.late_cancels, 0) < coalesce(old.late_cancels, 0) then
    raise exception 'Late-cancel count cannot be reduced directly.';
  end if;
  if old.join_cooldown_until is not null
     and old.join_cooldown_until > now()
     and (new.join_cooldown_until is null or new.join_cooldown_until < old.join_cooldown_until) then
    raise exception 'Active join cooldown cannot be bypassed.';
  end if;

  -- Prevent absurd self-inflation of trip / savings stats
  if coalesce(new.rides_completed, 0) < 0 or coalesce(new.rides_completed, 0) > coalesce(old.rides_completed, 0) + 50 then
    raise exception 'Invalid rides_completed update.';
  end if;
  if coalesce(new.total_saved_rm, 0) < 0 or coalesce(new.total_saved_rm, 0) > coalesce(old.total_saved_rm, 0) + 500 then
    raise exception 'Invalid total_saved_rm update.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_integrity on public.profiles;
create trigger trg_protect_profile_integrity
  before update on public.profiles
  for each row
  execute function public.protect_profile_integrity();

-- 3. Tighten ride_messages INSERT policy: every chat message must belong to auth.uid()
--    (prevents spoofing other users' IDs or arbitrary unattributed system messages)
drop policy if exists "Lobby participants can send messages" on public.ride_messages;
create policy "Lobby participants can send messages"
  on public.ride_messages for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and char_length(trim(body)) between 1 and 500
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.photo_verified = true
    )
  );
