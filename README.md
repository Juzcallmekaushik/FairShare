# FairShare — APU Grab Ride-Sharing PWA

**FairShare** is a mobile-first Progressive Web App (PWA) built for **Asia Pacific University (APU)** students waiting at Bukit Jalil bus stops when campus shuttle buses are late or overcrowded. Match with up to 3 other verified APU students at the same stop, split a Grab 4 ways (turning a RM12–16 ride into ~RM3–4 each), coordinate in real-time chat, and settle fairly via DuitNow / Touch 'n Go eWallet.

## Key Features

- **APU Student Verification**: Restricts accounts to `@mail.apu.edu.my` / `@apu.edu.my` emails and valid `TP0XXXXX` student IDs.
- **Preset Bukit Jalil ↔ APU Stops**: LRT Bukit Jalil, Parkhill Residence, Vista Komanwel, Endah Promenade, Fortune Park, Covillea / Arena Green, and Pavilion Bukit Jalil — with both **To APU** and **From APU** directions.
- **Live Bus-Delay Pulse**: Students at a stop can report packed queues or missing buses so others know it's time to share a Grab.
- **4-Seater & 6-Seater Ride Lobbies**: Live seat tracker, optional **Ladies-Only** preference, departure window, and exact meeting point notes.
- **Bus-Stop QR Code Join**: Show your phone screen to students waiting next to you so they can scan and claim Seat #3 or #4 in seconds.
- **Grab Handoff & Smart Fare Splitter**: Enter actual Grab fare + tolls, auto-split per rider, show savings vs solo, track paid status, share DuitNow/TnG handle, and launch the Grab app.
- **Real-Time Group Chat**: One-tap bus-stop quick replies + live messaging powered by Supabase Realtime.
- **Instant Demo Mode**: Works immediately out of the box with simulated APU riders before you connect your Supabase project.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173` on desktop (or use the network IP on your phone) — FairShare starts automatically in **Interactive Demo Mode** until you add Supabase credentials.

## Connecting Live Supabase Backend

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase Dashboard and run [`supabase/schema.sql`](./supabase/schema.sql).
3. Under **Authentication -> Providers -> Email**, keep Email enabled (optionally disable "Confirm email" during testing, or enable email OTP confirmation for production `@mail.apu.edu.my` verification).
4. Copy `.env.example` to `.env` and add your Project URL and Anon Key:

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
```

5. Restart `npm run dev` — FairShare will automatically switch from Demo Mode to **Live Supabase Realtime** mode.
