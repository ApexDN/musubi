# MUSUBI — Focus IDE

**MUSUBI** is a dark, neon IDE-style web app for **4+ concurrent users** to share live code, stream files (1 KB to 2 GB+) directly peer-to-peer, and keep a saved room history.

Built from the PeerDrop spec with the MUSUBI Stitch UI.

## What’s included

- **Realtime room + presence** (Supabase Realtime): join `/room/<code>` style rooms, see active peers, broadcast live code edits.
- **Live CodePad** (CodeMirror 6): syntax highlighting for TS/JS/Python/C++/Java/HTML/SQL, Code / Live Diff toggle, Copy, Save Snapshot.
- **FileMesh P2P transfer** (WebRTC via PeerJS): full-mesh direct file streaming with **64 KB chunks** and **4 MB bufferedAmount backpressure**. Metadata + done verification.
- **Disk streaming receiver**: File System Access API (`showSaveFilePicker`) on Chromium for flat RAM on large files; Blob download fallback for Safari/Firefox.
- **Saved history** (Supabase Postgres + optional Storage): code snapshots, P2P transfer logs, and optional cloud-pinned files (≤ 50 MB).
- **MUSUBI UI**: neon/b&w theme toggle with wave transition, ambient pixel animation, responsive IDE layout.

## Tech stack

- React + TypeScript + Vite + Tailwind CSS
- CodeMirror 6 (`@uiw/react-codemirror`)
- PeerJS (WebRTC DataChannels)
- Supabase (Realtime + Postgres + Storage)
- Vercel-ready static deploy

## Project structure

```text
src/
  lib/
    supabase.ts       # Supabase client + presence/broadcast + history/storage
    webrtcMesh.ts     # PeerJS full-mesh + 64KB chunk sender with backpressure
    diskReceiver.ts   # File System Access API disk writer + blob fallback
  components/
    CodePad.tsx       # CodeMirror editor + Live Diff + language picker
    FileMesh.tsx      # Drag/drop P2P sender + transfer progress
  types.ts
  App.tsx             # Room header, peers, history, wiring
supabase/schema.sql   # shared_history table
design/code.html      # Original Stitch UI reference
```

## Setup

```bash
npm install
cp .env.example .env.local
# fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

Open the printed local URL (optionally with `?room=482-910`).

### Supabase setup

1. Create a free project at https://supabase.com.
2. Run `supabase/schema.sql` in the SQL Editor.
3. Create a Storage bucket named **`peerdrop-files`** (public or with appropriate policies).
4. Put your Project URL and anon key in `.env.local`.

> The app runs in **local mode** (no realtime/history persistence) if Supabase env vars are missing.

### TURN (recommended)

For cross-network / strict campus Wi-Fi, set `VITE_TURN_URL`, `VITE_TURN_USER`, `VITE_TURN_PASS` in `.env.local` (e.g. Metered Open Relay or your own TURN server). Public STUN is configured by default.

## How file transfer works

- Sender slices file into **64 KB** `ArrayBuffer` chunks.
- Before each send, sender waits if any DataChannel `bufferedAmount > 4 MB` (backpressure).
- Receiver writes chunks directly to disk via File System Access API (Chromium). On Safari/Firefox it falls back to in-memory Blob download (warn for very large files).
- A `file-meta` message is sent first and a `file-done` message (with byte size) is sent last; receiver verifies size before closing.

## Deploy (Vercel)

1. Push this repo to GitHub.
2. Import into Vercel.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Project Settings → Environment Variables.
4. Deploy.

## Pre-launch test checklist

1. **4-user room:** open 4 tabs/laptops in same room; confirm presence and live code sync.
2. **File sizes:** transfer 1 KB, ~200 MB, and ~2 GB; verify RAM stays flat on Chromium (disk streaming).
3. **Cross-network:** Wi-Fi + mobile hotspot; confirm STUN/TURN connectivity.
4. **History:** save a code snapshot, complete a P2P transfer, pin a < 50 MB file, refresh and confirm reload.
5. **Supabase free tier:** if inactive > 7 days, unpause the Supabase project.

## Notes

- Receiving large files on non-Chromium browsers may use memory (fallback). Prefer Chrome/Edge for 2 GB+ transfers.
- Pinning is client-limited to 50 MB to match Supabase Free object limits.
- This is a functional skeleton with the MUSUBI UI; refine UI/flows as needed.
