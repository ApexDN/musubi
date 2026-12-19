-- MUSUBI saved history
create table if not exists shared_history (
  id uuid default gen_random_uuid() primary key,
  room_code text not null,
  sender_name text not null,
  item_type text not null,       -- 'code' | 'file_p2p' | 'file_cloud'
  title text,                    -- filename or snippet label
  language text,                 -- e.g. 'typescript', 'python', 'cpp'
  content text,                  -- code body (for 'code')
  file_size bigint,              -- bytes (for files)
  storage_path text,             -- path inside Storage bucket (if pinned)
  created_at timestamptz default now()
);

create index if not exists idx_history_room on shared_history (room_code, created_at desc);

-- For quick demos you can disable RLS. For production, add proper RLS policies.
-- alter table shared_history enable row level security;
-- create policy "public read" on shared_history for select using (true);
-- create policy "public insert" on shared_history for insert with check (true);
-- create policy "public delete" on shared_history for delete using (true);

-- Storage: create a public bucket named "peerdrop-files" in Supabase dashboard.
-- Enforce a 50 MB max upload in the client (Supabase Free max object size is 50 MB).
