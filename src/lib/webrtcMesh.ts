import Peer, { type DataConnection } from 'peerjs';
import type { FileMeta, FileDone, TransferState, WireMessage } from '../types';

const CHUNK_SIZE = 64 * 1024; // 64 KB
const BUFFER_HIGH = 4 * 1024 * 1024; // 4 MB backpressure threshold
const BUFFER_LOW = 512 * 1024;

type MeshEvents = {
  onPeerOpen: (id: string) => void;
  onConnChange: (peerIds: string[]) => void;
  onFileMeta: (meta: FileMeta, conn: DataConnection) => void;
  onFileChunk: (id: string, chunk: ArrayBuffer, conn: DataConnection) => void;
  onFileDone: (done: FileDone, conn: DataConnection) => void;
  onTransfer: (t: TransferState) => void;
  onError: (msg: string) => void;
};

export class WebRTCMesh {
  peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private pending = new Map<string, number>(); // peerId -> dial timestamp (ms)
  private events: MeshEvents;
  private myName: string;

  constructor(myName: string, events: MeshEvents) {
    this.myName = myName;
    this.events = events;
  }

  start() {
    const iceServers: RTCIceServer[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ];
    // Optional TURN via env (Metered/OpenRelay style)
    const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined;
    const turnUser = import.meta.env.VITE_TURN_USER as string | undefined;
    const turnPass = import.meta.env.VITE_TURN_PASS as string | undefined;
    if (turnUrl) iceServers.push({ urls: turnUrl, username: turnUser, credential: turnPass });

    this.peer = new Peer({
      config: { iceServers },
      debug: 0,
    });

    this.peer.on('open', (id) => this.events.onPeerOpen(id));
    this.peer.on('connection', (conn) => this.wireConn(conn));
    this.peer.on('error', (err) => {
      console.warn('peer error', err);
      this.events.onError(err?.type || 'peer-error');
    });
    this.peer.on('disconnected', () => {
      // try to reconnect to signaling
      try { this.peer?.reconnect(); } catch {}
    });
  }

  /** Ensure connections to all known peer ids (full mesh).
   *  Dials any missing peer (pending-guarded), retries dropped channels on
   *  subsequent syncs (presence sync + periodic reconciliation), and expires
   *  stuck dials after 15 s so ghost/dead peers don't block reconnection. */
  syncPeers(peerIds: string[]) {
    if (!this.peer) return;
    const myId = this.peer.id;
    const now = Date.now();
    for (const id of peerIds) {
      if (!id || id === myId) continue;
      if (this.conns.has(id)) continue;
      const pendingAt = this.pending.get(id);
      if (pendingAt && now - pendingAt < 15000) continue; // dial already in flight
      this.pending.set(id, now);
      try {
        const conn = this.peer.connect(id, { reliable: true });
        this.wireConn(conn);
      } catch (e) {
        console.warn('connect failed', e);
        this.pending.delete(id);
      }
    }
    // cleanup stale
    for (const [id, conn] of this.conns) {
      if (!peerIds.includes(id)) {
        try { conn.close(); } catch {}
        this.conns.delete(id);
      }
    }
    for (const id of [...this.pending.keys()]) {
      if (!peerIds.includes(id)) this.pending.delete(id);
    }
    this.events.onConnChange([...this.conns.keys()]);
  }

  private wireConn(conn: DataConnection) {
    conn.on('open', () => {
      this.pending.delete(conn.peer);
      this.conns.set(conn.peer, conn);
      this.events.onConnChange([...this.conns.keys()]);
    });
    conn.on('data', (data) => this.handleData(data as WireMessage, conn));
    conn.on('close', () => {
      this.pending.delete(conn.peer);
      if (this.conns.get(conn.peer) === conn) this.conns.delete(conn.peer);
      this.events.onConnChange([...this.conns.keys()]);
    });
    conn.on('error', (err) => {
      console.warn('conn error', err);
      this.pending.delete(conn.peer);
      if (this.conns.get(conn.peer) === conn) this.conns.delete(conn.peer);
      this.events.onConnChange([...this.conns.keys()]);
    });
  }

  private handleData(msg: WireMessage, conn: DataConnection) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'file-meta') this.events.onFileMeta(msg, conn);
    else if (msg.type === 'file-chunk') this.events.onFileChunk(msg.id, msg.chunk, conn);
    else if (msg.type === 'file-done') this.events.onFileDone(msg, conn);
  }

  getConnectionCount() {
    return this.conns.size;
  }

  async sendFileToAll(file: File) {
    const peers = [...this.conns.values()].filter((c) => c.open);
    if (peers.length === 0) {
      this.events.onError('No connected peers to send to.');
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const meta: FileMeta = { type: 'file-meta', id, name: file.name, size: file.size, from: this.myName };
    for (const c of peers) c.send(meta);

    let offset = 0;
    let lastTime = Date.now();
    let lastBytes = 0;
    let speedBps = 0;

    this.events.onTransfer({ id, name: file.name, size: file.size, progress: 0, speedBps: 0, direction: 'out', status: 'transferring' });

    while (offset < file.size) {
      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const buf = await slice.arrayBuffer();
      // backpressure across all peers
      await Promise.all(peers.map((c) => this.waitForBuffer(c)));
      for (const c of peers) {
        if (c.open) c.send({ type: 'file-chunk', id, chunk: buf });
      }
      offset += buf.byteLength;

      const now = Date.now();
      const dt = (now - lastTime) / 1000;
      if (dt >= 0.4) {
        speedBps = (offset - lastBytes) / dt;
        lastTime = now;
        lastBytes = offset;
      }
      this.events.onTransfer({
        id, name: file.name, size: file.size,
        progress: Math.min(100, (offset / file.size) * 100),
        speedBps, direction: 'out', status: 'transferring',
      });
    }

    const done: FileDone = { type: 'file-done', id, size: file.size };
    for (const c of peers) if (c.open) c.send(done);
    this.events.onTransfer({ id, name: file.name, size: file.size, progress: 100, speedBps, direction: 'out', status: 'done' });
  }

  private waitForBuffer(conn: DataConnection): Promise<void> {
    const dc = (conn as any).dataChannel as RTCDataChannel | undefined;
    if (!dc) return Promise.resolve();
    if (dc.bufferedAmount <= BUFFER_HIGH) return Promise.resolve();
    return new Promise((resolve) => {
      const onLow = () => {
        if (dc.bufferedAmount <= BUFFER_LOW) {
          dc.removeEventListener('bufferedamountlow', onLow);
          resolve();
        }
      };
      try { dc.bufferedAmountLowThreshold = BUFFER_LOW; } catch {}
      dc.addEventListener('bufferedamountlow', onLow);
      // safety timeout
      setTimeout(() => { dc.removeEventListener('bufferedamountlow', onLow); resolve(); }, 2000);
    });
  }

  destroy() {
    for (const c of this.conns.values()) { try { c.close(); } catch {} }
    this.conns.clear();
    try { this.peer?.destroy(); } catch {}
    this.peer = null;
  }
}
