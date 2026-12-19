import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { HistoryItem, PeerInfo } from '../types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && key);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, key!, { realtime: { params: { eventsPerSecond: 20 } } })
  : null;

export type RoomCallbacks = {
  onPresence: (peers: PeerInfo[]) => void;
  onCode: (payload: { content: string; language: string; sender: string; senderId: string }) => void;
};

export function joinRoom(roomCode: string, me: PeerInfo, cb: RoomCallbacks): RealtimeChannel | null {
  if (!supabase) return null;
  const channel = supabase.channel(`room-${roomCode}`, {
    config: { presence: { key: me.peerId } },
  });

  channel.on('presence', { event: 'sync' }, () => {
    const state = channel.presenceState();
    const peers: PeerInfo[] = [];
    for (const [, presences] of Object.entries(state)) {
      for (const p of presences as any[]) {
        peers.push({
          id: p.peerId,
          name: p.name,
          peerId: p.peerId,
          role: p.role || 'Guest',
          status: p.status || 'Online',
          color: p.color || '#FF3B93',
        });
      }
    }
    // stable order: host first then name
    peers.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'Host' ? -1 : 1));
    cb.onPresence(peers);
  });

  channel.on('broadcast', { event: 'code-update' }, ({ payload }) => {
    if (!payload || payload.senderId === me.peerId) return;
    cb.onCode(payload as any);
  });

  channel.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await channel.track({
        name: me.name,
        peerId: me.peerId,
        role: me.role,
        status: me.status,
        color: me.color,
      });
    }
  });

  return channel;
}

export async function broadcastCode(
  channel: RealtimeChannel | null,
  payload: { content: string; language: string; sender: string; senderId: string },
) {
  if (!channel) return;
  await channel.send({ type: 'broadcast', event: 'code-update', payload });
}

export async function fetchHistory(roomCode: string): Promise<HistoryItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('shared_history')
    .select('*')
    .eq('room_code', roomCode)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    console.warn('fetchHistory error', error.message);
    return [];
  }
  return (data as HistoryItem[]) || [];
}

export async function saveHistory(item: Omit<HistoryItem, 'id' | 'created_at'>): Promise<HistoryItem | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('shared_history').insert(item).select().single();
  if (error) {
    console.warn('saveHistory error', error.message);
    return null;
  }
  return data as HistoryItem;
}

export async function deleteHistory(id: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('shared_history').delete().eq('id', id);
}

export async function pinFileToStorage(roomCode: string, file: File): Promise<string | null> {
  if (!supabase) return null;
  if (file.size > 50 * 1024 * 1024) throw new Error('Pin limit is 50 MB on Supabase Free');
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${roomCode}/${Date.now()}-${safe}`;
  const { error } = await supabase.storage.from('peerdrop-files').upload(path, file, { upsert: false });
  if (error) throw error;
  return path;
}

export function getPublicFileUrl(path: string): string | null {
  if (!supabase) return null;
  const { data } = supabase.storage.from('peerdrop-files').getPublicUrl(path);
  return data.publicUrl;
}
