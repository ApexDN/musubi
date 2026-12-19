import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import CodePad from './components/CodePad';
import FileMesh from './components/FileMesh';
import type { HistoryItem, LangId, PeerInfo, TransferState } from './types';
import {
  isSupabaseConfigured, joinRoom, broadcastCode, fetchHistory, saveHistory,
  pinFileToStorage, getPublicFileUrl, deleteHistory,
} from './lib/supabase';
import { WebRTCMesh } from './lib/webrtcMesh';
import { DiskReceiver } from './lib/diskReceiver';
import type { RealtimeChannel } from '@supabase/supabase-js';

function uid() { return Math.random().toString(36).slice(2, 10); }
function roomFromUrl() {
  const u = new URL(window.location.href);
  return u.searchParams.get('room') || '482-910';
}
function ensureName() {
  const k = 'musubi_name';
  let n = localStorage.getItem(k);
  if (!n) {
    n = (prompt('Your display name for this room?') || '').trim() || `User-${uid().slice(0,4)}`;
    localStorage.setItem(k, n);
  }
  return n;
}
function fmtAgo(iso: string) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s/60)}m ago`;
  if (s < 86400) return `${Math.floor(s/3600)}h ago`;
  return `${Math.floor(s/86400)}d ago`;
}
function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n/1024).toFixed(1)} KB`;
  if (n < 1024*1024*1024) return `${(n/(1024*1024)).toFixed(1)} MB`;
  return `${(n/(1024*1024*1024)).toFixed(2)} GB`;
}

const COLORS = ['#FF3B93','#00C2FF','#00E5FF','#C084FC','#F59E0B'];

export default function App() {
  const [roomCode] = useState(roomFromUrl);
  const [name] = useState(ensureName);
  const [myPeerId, setMyPeerId] = useState('');
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [code, setCode] = useState<string>(`// MUSUBI live pad\n// Share this room link and code together in realtime.\n\nexport function hello(name: string) {\n  return \`Hello, \${name}!\`;\n}\n`);
  const [language, setLanguage] = useState<LangId>('typescript');
  const [remoteCode, setRemoteCode] = useState<string>('');
  const [remoteSender, setRemoteSender] = useState<string>('');
  const [mode, setMode] = useState<'code'|'diff'>('diff');
  const [filter, setFilter] = useState<'all'|'code'|'file'>('all');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [transfers, setTransfers] = useState<TransferState[]>([]);
  const [transferDownloads, setTransferDownloads] = useState<Record<string, string>>({});
  const [historyDownloads, setHistoryDownloads] = useState<Record<string, string>>({});
  const [pinToCloud, setPinToCloud] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'color'|'bw'>('color');
  const [anim, setAnim] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const meshRef = useRef<WebRTCMesh | null>(null);
  const receiverRef = useRef<DiskReceiver | null>(null);
  const myPeerIdRef = useRef('');
  const codeRef = useRef(code);
  const langRef = useRef(language);
  codeRef.current = code; langRef.current = language;
  const peersRef = useRef<PeerInfo[]>([]);
  peersRef.current = peers;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 1800);
  }, []);

  // Init mesh + disk receiver
  useEffect(() => {
    const receiver = new DiskReceiver({
      onTransfer: (t) => setTransfers(prev => upsertTransfer(prev, t)),
    });
    receiverRef.current = receiver;

    const mesh = new WebRTCMesh(name, {
      onPeerOpen: (id) => { setMyPeerId(id); myPeerIdRef.current = id; },
      onConnChange: () => { /* presence drives peers; count shown from mesh */ setPeers(p => [...p]); },
      onFileMeta: async (meta) => { await receiver.prepare(meta); },
      onFileChunk: async (id, chunk) => { await receiver.pushChunk(id, chunk); },
      onFileDone: async (done) => {
        const { ok, blobUrl } = await receiver.finalize(done.id, done.size);
        if (ok && blobUrl) {
          setTransferDownloads(prev => ({ ...prev, [done.id]: blobUrl }));
        }
        // log to history
        const item = {
          room_code: roomCode, sender_name: 'Peer', item_type: 'file_p2p' as const,
          title: transfersRefName(done.id) || 'file', language: null, content: null,
          file_size: done.size, storage_path: null,
        };
        if (ok && isSupabaseConfigured) {
          saveHistory(item).then((r) => {
            if (r) {
              setHistory(h => [r, ...h]);
              if (blobUrl) setHistoryDownloads(prev => ({ ...prev, [r.id]: blobUrl }));
            }
          });
        } else if (ok && !isSupabaseConfigured) {
          const local: HistoryItem = { ...item, id: uid(), created_at: new Date().toISOString() };
          setHistory(h => [local, ...h]);
          if (blobUrl) setHistoryDownloads(prev => ({ ...prev, [local.id]: blobUrl }));
        }
        if (ok) {
          showToast(blobUrl ? `Received ✓ ${item.title} — tap Download to save again` : `Received ✓ ${item.title} saved to disk`);
        }
      },
      onTransfer: (t) => setTransfers(prev => upsertTransfer(prev, t)),
      onError: (msg) => console.warn('mesh:', msg),
    });
    mesh.start();
    meshRef.current = mesh;
    return () => { mesh.destroy(); channelRef.current?.unsubscribe(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Join supabase room once we have peerId
  useEffect(() => {
    if (!myPeerId) return;
    const me: PeerInfo = { id: myPeerId, name, peerId: myPeerId, role: 'Host', status: 'Online', color: COLORS[0] };
    // show self immediately
    setPeers((prev) => prev.some(p => p.peerId === myPeerId) ? prev : [me, ...prev]);
    if (!isSupabaseConfigured) return;
    const ch = joinRoom(roomCode, me, {
      onPresence: (ps) => {
        setPeers(ps.length ? ps : [me]);
        // sync mesh
        const ids = ps.map(p => p.peerId);
        meshRef.current?.syncPeers(ids);
      },
      onCode: (payload) => { setRemoteCode(payload.content); setRemoteSender(payload.sender); },
    });
    channelRef.current = ch;
    fetchHistory(roomCode).then(setHistory);
    return () => { ch?.unsubscribe(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myPeerId]);

  // Periodic mesh reconciliation: re-dial dropped DTLS channels even when
  // presence membership doesn't change (prevents "2 Online · 0 DTLS Mesh").
  useEffect(() => {
    const t = window.setInterval(() => {
      const ids = peersRef.current.map(p => p.peerId).filter(Boolean);
      if (ids.length) meshRef.current?.syncPeers(ids);
    }, 4000);
    return () => window.clearInterval(t);
  }, []);

  // Broadcast code (debounced)
  useEffect(() => {
    if (!channelRef.current) return;
    const t = window.setTimeout(() => {
      broadcastCode(channelRef.current, { content: code, language, sender: name, senderId: myPeerIdRef.current });
    }, 150);
    return () => window.clearTimeout(t);
  }, [code, language, name]);

  const transferNamesRef = useRef<Record<string,string>>({});
  const transfersRefName = (id: string) => transferNamesRef.current[id];

  function upsertTransfer(prev: TransferState[], t: TransferState) {
    transferNamesRef.current[t.id] = t.name;
    const i = prev.findIndex(x => x.id === t.id && x.direction === t.direction);
    if (i === -1) return [t, ...prev].slice(0, 8);
    const next = prev.slice(); next[i] = { ...next[i], ...t }; return next;
  }

  const onCopyRoom = async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomCode)}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    showToast(`Room URL /room/${roomCode} copied`);
  };
  const onCopyCode = async () => {
    await navigator.clipboard?.writeText(code).catch(() => {});
    showToast('CodePad snippet copied');
  };
  const onSaveSnapshot = async () => {
    const item = {
      room_code: roomCode, sender_name: name, item_type: 'code' as const,
      title: `snippet.${language === 'typescript' ? 'ts' : language}`,
      language, content: code, file_size: null, storage_path: null,
    };
    if (!isSupabaseConfigured) {
      const local: HistoryItem = { ...item, id: uid(), created_at: new Date().toISOString() };
      setHistory(h => [local, ...h]);
      showToast('Snapshot saved locally (Supabase not configured)');
      return;
    }
    const saved = await saveHistory(item);
    if (saved) { setHistory(h => [saved, ...h]); showToast('Snapshot saved to Postgres'); }
    else showToast('Could not save snapshot');
  };

  const onSendFile = async (file: File) => {
    if (file.size > 2 * 1024 * 1024 * 1024) { showToast('File exceeds 2 GB limit'); return; }
    // optional cloud pin
    if (pinToCloud && file.size <= 50 * 1024 * 1024 && isSupabaseConfigured) {
      try {
        const path = await pinFileToStorage(roomCode, file);
        if (path) {
          const saved = await saveHistory({
            room_code: roomCode, sender_name: name, item_type: 'file_cloud',
            title: file.name, language: null, content: null, file_size: file.size, storage_path: path,
          });
          if (saved) setHistory(h => [saved, ...h]);
          showToast('Pinned to Supabase Cloud');
        }
      } catch (e: any) { showToast(e?.message || 'Pin failed'); }
    } else if (pinToCloud && file.size > 50 * 1024 * 1024) {
      showToast('Pin skipped: file is over 50 MB');
    }

    await meshRef.current?.sendFileToAll(file);
    // log p2p
    if (isSupabaseConfigured) {
      const saved = await saveHistory({
        room_code: roomCode, sender_name: name, item_type: 'file_p2p',
        title: file.name, language: null, content: null, file_size: file.size, storage_path: null,
      });
      if (saved) setHistory(h => [saved, ...h]);
    } else {
      const local: HistoryItem = { id: uid(), room_code: roomCode, sender_name: name, item_type: 'file_p2p', title: file.name, language: null, content: null, file_size: file.size, storage_path: null, created_at: new Date().toISOString() };
      setHistory(h => [local, ...h]);
    }
  };

  const onLoadHistory = (item: HistoryItem) => {
    if (item.item_type === 'code' && item.content) {
      setCode(item.content);
      if (item.language) setLanguage(item.language as LangId);
      setMode('code');
      showToast(`Loaded ${item.title}`);
    } else if (item.item_type === 'file_cloud' && item.storage_path) {
      const url = getPublicFileUrl(item.storage_path);
      if (url) window.open(url, '_blank');
      else showToast('Storage not configured');
    }
  };

  const onDeleteHistory = async (item: HistoryItem) => {
    if (isSupabaseConfigured) await deleteHistory(item.id);
    setHistory(h => h.filter(x => x.id !== item.id));
  };

  // theme/anim
  useEffect(() => {
    if (theme === 'bw') document.body.dataset.theme = 'bw'; else delete document.body.dataset.theme;
  }, [theme]);

  const filteredHistory = useMemo(() => history.filter(h => filter === 'all' ? true : filter === 'code' ? h.item_type === 'code' : h.item_type !== 'code'), [history, filter]);
  const onlineCount = Math.max(peers.length, 1);
  const meshCount = meshRef.current?.getConnectionCount() ?? 0;

  const setThemeMode = (m: 'color'|'bw') => { setTheme(m); setMenuOpen(false); showToast(m === 'bw' ? 'Switched to Black & White theme' : 'Switched to Neon Color theme'); };
  const setAnimMode = (on: boolean) => { setAnim(on); setMenuOpen(false); showToast(on ? 'Background animation turned on' : 'Background animation turned off'); };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="sticky top-0 z-20 bg-gradient-to-r from-primary-container via-surface to-success-container border-b border-outline px-gutter-lg py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <MusubiLogo />
            <span className="font-code text-code-sm text-on-surface-variant">IDE Workbench</span>
          </div>
          <div className="flex items-center gap-gutter-xs bg-surface-container border border-outline-variant rounded-sm px-gutter-sm py-gutter-xs">
            <span className="font-code text-code-sm text-on-surface-variant">/room/</span>
            <span className="font-code text-code-sm text-on-surface tabular-nums">{roomCode}</span>
            <button type="button" aria-label="Copy room link" onClick={onCopyRoom}
              className="ml-gutter-xs inline-flex items-center justify-center w-5 h-5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors duration-state-change cursor-pointer">
              <span className="material-symbols-outlined text-body-sm" aria-hidden="true">content_copy</span>
            </button>
          </div>
          {!isSupabaseConfigured && (
            <span className="font-code text-code-sm text-on-surface-variant px-gutter-sm py-gutter-xs rounded-sm bg-surface-container border border-outline-variant">local mode (no Supabase)</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="relative">
            <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o=>!o)}
              className="inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-sm border border-outline-variant bg-surface-container text-on-surface hover:bg-surface-container-high font-label text-label-sm transition-colors duration-state-change cursor-pointer">
              <span className="material-symbols-outlined text-body-sm text-primary" aria-hidden="true">tune</span>
              <span>{theme === 'bw' ? 'B&W' : 'Color'} · {anim ? 'Anim On' : 'Anim Off'}</span>
              <span className="material-symbols-outlined text-body-sm text-on-surface-variant" aria-hidden="true">expand_more</span>
            </button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 mt-1.5 w-56 rounded-sm bg-surface-container border border-outline shadow-xl z-30 p-1.5 flex flex-col gap-1">
                <div className="px-2 py-1 font-label text-label-sm uppercase tracking-wider text-on-surface-variant">Theme</div>
                <MenuRadio active={theme==='color'} onClick={() => setThemeMode('color')} icon="palette" label="Color (Neon)" />
                <MenuRadio active={theme==='bw'} onClick={() => setThemeMode('bw')} icon="contrast" label="Black & White" />
                <div className="my-1 border-t border-outline-variant"></div>
                <div className="px-2 py-1 font-label text-label-sm uppercase tracking-wider text-on-surface-variant">Background Animation</div>
                <MenuRadio active={anim} onClick={() => setAnimMode(true)} icon="auto_awesome" label="Anim: On" />
                <MenuRadio active={!anim} onClick={() => setAnimMode(false)} icon="motion_photos_off" label="Anim: Off" />
              </div>
            )}
          </div>
          <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-success-container text-on-success-container">
            <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden="true"></span>
            <span className="font-label text-label-sm tabular-nums">{onlineCount} Online · {meshCount} DTLS Mesh</span>
          </span>
          <button type="button" onClick={onSaveSnapshot} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change cursor-pointer">
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">bookmark_add</span>
            <span className="font-body text-label-lg">Save Snapshot</span>
          </button>
        </div>
      </header>

      {/* Main grid */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        {/* Sidebar */}
        <aside aria-label="Peers and Saved History" className="relative lg:col-span-3 bg-surface border-b lg:border-b-0 lg:border-r border-outline-variant flex flex-col justify-between min-w-0">
          {anim && <PixelCanvas />}
          <div className="relative z-10 p-gutter-lg flex flex-col gap-gutter-xl">
            <section aria-label="Connected peers" className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between pb-gutter-xs border-b border-outline-variant">
                <h2 className="font-headline text-label-sm uppercase text-on-surface-variant">Active Peers ({onlineCount})</h2>
                <span className="font-code text-code-sm text-on-surface-variant tabular-nums">live</span>
              </div>
              <div className="flex flex-col gap-gutter-xs">
                {peers.map((p) => (
                  <div key={p.peerId} className="flex items-center justify-between px-gutter-sm py-gutter-xs rounded-sm bg-surface-container">
                    <div className="flex items-center gap-gutter-sm min-w-0">
                      <span className="w-2 h-2 rounded-full bg-success shrink-0" aria-hidden="true"></span>
                      <span className="font-body text-body-sm text-on-surface truncate">{p.name}{p.peerId===myPeerId?' (You)':''}</span>
                    </div>
                    <span className="font-code text-code-sm text-on-surface-variant">{p.peerId===myPeerId ? 'Host' : 'Peer'}</span>
                  </div>
                ))}
                {peers.length === 0 && <div className="text-body-sm text-on-surface-variant px-gutter-sm">Connecting…</div>}
              </div>
            </section>

            <section aria-label="Saved History Explorer" className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between pb-gutter-xs border-b border-outline-variant">
                <h2 className="font-headline text-label-sm uppercase text-on-surface-variant">Saved History</h2>
                <span className="font-code text-code-sm text-on-surface-variant tabular-nums">{filteredHistory.length} items</span>
              </div>
              <div className="flex flex-wrap gap-gutter-xs" role="tablist" aria-label="History filter">
                {(['all','code','file'] as const).map(f => (
                  <button key={f} type="button" onClick={() => setFilter(f)}
                    className={`px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm cursor-pointer ${filter===f ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`}>
                    {f === 'all' ? 'All' : f === 'code' ? 'Code' : 'Files'}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-gutter-xs max-h-[360px] overflow-auto pr-1">
                {filteredHistory.map((item) => (
                  <div key={item.id} className="w-full text-left px-gutter-sm py-gutter-sm rounded-sm bg-surface-container hover:bg-surface-container-high border border-outline-variant flex items-center justify-between gap-gutter-sm">
                    <button type="button" onClick={() => onLoadHistory(item)} className="min-w-0 text-left flex-1 cursor-pointer">
                      <div className="font-code text-code-sm text-on-surface truncate">{item.title}</div>
                      <div className="font-body text-body-sm text-on-surface-variant truncate">
                        {item.sender_name} · {item.file_size ? fmtBytes(item.file_size) : fmtAgo(item.created_at)}
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {item.item_type === 'code' ? (item.language || 'code').slice(0,4).toUpperCase() : item.item_type === 'file_cloud' ? 'Pinned' : 'P2P'}
                      </span>
                      {item.item_type === 'file_cloud' && item.storage_path && getPublicFileUrl(item.storage_path) ? (
                        <a href={getPublicFileUrl(item.storage_path)!} target="_blank" rel="noreferrer" download={item.title}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm cursor-pointer hover:opacity-90"
                          aria-label={`Download ${item.title}`}>
                          <span className="material-symbols-outlined text-body-sm" aria-hidden="true">download</span>
                          Download
                        </a>
                      ) : item.item_type !== 'code' && historyDownloads[item.id] ? (
                        <a href={historyDownloads[item.id]} download={item.title}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm cursor-pointer hover:opacity-90"
                          aria-label={`Download ${item.title}`}>
                          <span className="material-symbols-outlined text-body-sm" aria-hidden="true">download</span>
                          Download
                        </a>
                      ) : item.item_type !== 'code' ? (
                        <button type="button" disabled
                          title="P2P log only — file bytes were only on your device during the live transfer. Ask the sender to resend, ideally with Pin to Cloud ticked."
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm bg-surface-container-high text-on-surface-variant font-label text-label-sm opacity-50 cursor-not-allowed"
                          aria-label="Download unavailable for P2P log">
                          <span className="material-symbols-outlined text-body-sm" aria-hidden="true">download</span>
                          Download
                        </button>
                      ) : null}
                      <button type="button" onClick={() => onDeleteHistory(item)} className="text-on-surface-variant hover:text-on-surface cursor-pointer" aria-label="Delete">
                        <span className="material-symbols-outlined text-body-sm">close</span>
                      </button>
                    </div>
                  </div>
                ))}
                {filteredHistory.length === 0 && <div className="text-body-sm text-on-surface-variant px-gutter-sm py-gutter-sm">No history yet.</div>}
              </div>
            </section>
          </div>
          <div className="relative z-10 px-gutter-lg py-gutter-md border-t border-outline-variant flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">Supabase Storage</span>
            <span className="font-code text-code-sm text-on-surface tabular-nums">{isSupabaseConfigured ? 'cloud ready' : 'not configured'}</span>
          </div>
        </aside>

        {/* Editor + dock */}
        <div className="lg:col-span-9 flex flex-col min-w-0">
          <CodePad
            value={code}
            language={language}
            remoteValue={remoteCode}
            remoteSender={remoteSender}
            mode={mode}
            onChange={setCode}
            onLanguageChange={setLanguage}
            onModeChange={setMode}
            onCopy={onCopyCode}
            fileName="musubi-pad"
          />
          <FileMesh
            transfers={transfers}
            pinToCloud={pinToCloud}
            onPinToggle={setPinToCloud}
            onSendFile={onSendFile}
            peerCount={meshCount}
            downloads={transferDownloads}
          />
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-gutter-lg py-gutter-sm rounded-sm bg-surface-container-high border border-outline text-on-surface font-body text-body-sm shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function MenuRadio({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: string; label: string }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={active} onClick={onClick}
      className={`w-full flex items-center justify-between px-2 py-1.5 rounded-sm font-label text-label-sm transition-colors duration-state-change cursor-pointer ${active ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'}`}>
      <span className="inline-flex items-center gap-2">
        <span className="material-symbols-outlined text-body-sm" aria-hidden="true">{icon}</span>
        <span>{label}</span>
      </span>
      {active && <span className="material-symbols-outlined text-body-sm" aria-hidden="true">check</span>}
    </button>
  );
}

function MusubiLogo() {
  return (
    <svg viewBox="0 0 176 42" className="h-8 w-auto shrink-0" role="img" aria-label="MUSUBI">
      <defs>
        <linearGradient id="musubi-neon-pulse" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#00E5FF"></stop>
          <stop offset="50%" stopColor="#C084FC"></stop>
          <stop offset="100%" stopColor="#FF3B93"></stop>
        </linearGradient>
      </defs>
      <g className="musubi-logo-group" fill="url(#musubi-neon-pulse)">
        <circle cx="7" cy="29" r="5"></circle>
        <path d="M16 8 H25 L32 20 L39 8 H48 V36 H40 V20 L32 32 L24 20 V36 H16 Z"></path>
        <path d="M51 14 H59 V28 H67 V14 H75 V36 H51 Z"></path>
        <path d="M78 8 H102 V15 H86 V18 H102 V36 H78 V29 H94 V25 H78 Z"></path>
        <path d="M105 6 H113 V22 H121 V6 H129 V30 H105 Z"></path>
        <path fillRule="evenodd" d="M132 10 H156 V21 H153 V24 H158 V36 H132 Z M140 16 V20 H148 V16 Z M140 26 V30 H150 V26 Z"></path>
        <rect x="161" y="6" width="9" height="6"></rect>
        <rect x="161" y="15" width="9" height="21"></rect>
      </g>
    </svg>
  );
}

function PixelCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvasEl = ref.current; if (!canvasEl) return;
    const context = canvasEl.getContext('2d'); if (!context) return;
    const canvas: HTMLCanvasElement = canvasEl;
    const ctx: CanvasRenderingContext2D = context;
    const cellSize = 18;
    let cols = 0, rowsCount = 0, cells = new Float32Array(0), colorIdx = new Uint8Array(0), lastSpawn = 0, raf = 0;
    const neon = [[0,229,255],[192,132,252],[255,59,147]];
    const bw = [[255,255,255],[212,212,212],[163,163,163]];
    const pal = () => (document.body.dataset.theme === 'bw' ? bw : neon);

    function resize() {
      const parent = canvas.parentElement; if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr,0,0,dpr,0,0);
      cols = Math.ceil(rect.width / cellSize); rowsCount = Math.ceil(rect.height / cellSize);
      cells = new Float32Array(cols * rowsCount); colorIdx = new Uint8Array(cols * rowsCount);
      spark(14);
    }
    function spark(count: number) {
      for (let i=0;i<count;i++){
        const c = Math.floor(Math.random()*cols); const r = Math.floor(Math.random()*rowsCount);
        const idx = r*cols+c; if (idx<0||idx>=cells.length) continue;
        cells[idx] = 0.75 + Math.random()*0.25; colorIdx[idx] = Math.floor(Math.random()*pal().length);
      }
    }
    function tick(now: number) {
      ctx.clearRect(0,0,canvas.width,canvas.height);
      if (now - lastSpawn > 160) { spark(2); lastSpawn = now; }
      const p = pal();
      for (let r=0;r<rowsCount;r++) for (let c=0;c<cols;c++){
        const idx=r*cols+c; const e=cells[idx]; if (e>0.01){
          const [cr,cg,cb]=p[colorIdx[idx]%p.length]; const x=c*cellSize+1; const y=r*cellSize+1; const size=cellSize-2;
          ctx.fillStyle=`rgba(${cr},${cg},${cb},${(e*0.24).toFixed(3)})`; ctx.fillRect(x,y,size,size);
          ctx.strokeStyle=`rgba(${cr},${cg},${cb},${(e*0.55).toFixed(3)})`; ctx.lineWidth=1; ctx.strokeRect(x+0.5,y+0.5,size-1,size-1);
          cells[idx]*=0.955;
        } else { cells[idx]=0; }
      }
      raf = requestAnimationFrame(tick);
    }
    const ro = new ResizeObserver(resize); if (canvas.parentElement) ro.observe(canvas.parentElement);
    window.addEventListener('resize', resize); resize(); raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', resize); };
  }, []);
  return <canvas ref={ref} className="pixel-cursor-canvas pointer-events-none absolute inset-0 w-full h-full z-0" aria-hidden="true" />;
}
