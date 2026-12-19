import type { FileMeta, TransferState } from '../types';

// Keep an in-tab Blob copy (for the Download button) up to this size.
// Larger files stream to disk only, to keep RAM flat on 2 GB transfers.
const KEEP_BLOB_MAX_BYTES = 250 * 1024 * 1024;

type Sink = {
  meta: FileMeta;
  received: number;
  writable?: FileSystemWritableFileStream;
  chunks?: BlobPart[];
  lastTime: number;
  lastBytes: number;
  speedBps: number;
};

type ReceiverEvents = {
  onTransfer: (t: TransferState) => void;
};

export class DiskReceiver {
  private sinks = new Map<string, Sink>();
  private events: ReceiverEvents;
  private useFSA: boolean;

  constructor(events: ReceiverEvents) {
    this.events = events;
    this.useFSA = typeof (window as any).showSaveFilePicker === 'function';
  }

  get mode() {
    return this.useFSA ? 'disk-stream' : 'memory-blob';
  }

  async prepare(meta: FileMeta) {
    if (this.sinks.has(meta.id)) return;
    const sink: Sink = { meta, received: 0, chunks: [], lastTime: Date.now(), lastBytes: 0, speedBps: 0 };

    if (this.useFSA) {
      try {
        const handle = await (window as any).showSaveFilePicker({ suggestedName: meta.name });
        sink.writable = await handle.createWritable();
        // Dual-save: also keep an in-tab Blob (≤250 MB) so the transfer card
        // can offer a Download button to re-save anytime during the session.
        sink.chunks = meta.size <= KEEP_BLOB_MAX_BYTES ? [] : undefined;
      } catch (e) {
        // user cancelled or API failed -> fall back to blob
        console.warn('FSA picker cancelled/failed, falling back to blob', e);
        sink.chunks = [];
      }
    } else {
      sink.chunks = [];
      // warn for big files on fallback
      if (meta.size > 150 * 1024 * 1024) {
        console.warn('Large file on non-FSA browser: memory usage may spike.');
      }
    }

    this.sinks.set(meta.id, sink);
    this.events.onTransfer({
      id: meta.id, name: meta.name, size: meta.size, progress: 0, speedBps: 0,
      direction: 'in', status: 'transferring', peerName: meta.from,
    });
  }

  async pushChunk(id: string, chunk: ArrayBuffer) {
    const sink = this.sinks.get(id);
    if (!sink) return;
    if (sink.writable) {
      await sink.writable.write(chunk);
      if (sink.chunks) sink.chunks.push(chunk.slice(0)); // session copy for Download button
    } else {
      sink.chunks!.push(chunk);
    }
    sink.received += chunk.byteLength;
    const now = Date.now();
    const dt = (now - sink.lastTime) / 1000;
    if (dt >= 0.4) {
      sink.speedBps = (sink.received - sink.lastBytes) / dt;
      sink.lastTime = now;
      sink.lastBytes = sink.received;
    }
    this.events.onTransfer({
      id, name: sink.meta.name, size: sink.meta.size,
      progress: Math.min(100, (sink.received / sink.meta.size) * 100),
      speedBps: sink.speedBps, direction: 'in', status: 'transferring', peerName: sink.meta.from,
    });
  }

  async finalize(id: string, reportedSize: number): Promise<{ ok: boolean; blobUrl: string | null }> {
    const sink = this.sinks.get(id);
    if (!sink) return { ok: false, blobUrl: null };
    const ok = sink.received === reportedSize && reportedSize === sink.meta.size;
    this.events.onTransfer({
      id, name: sink.meta.name, size: sink.meta.size,
      progress: 100, speedBps: sink.speedBps, direction: 'in',
      status: ok ? 'verifying' : 'error', peerName: sink.meta.from,
    });

    let blobUrl: string | null = null;
    try {
      if (sink.writable) {
        await sink.writable.close();
        // Session copy for the card Download button (already saved to disk above).
        if (sink.chunks && sink.chunks.length > 0) {
          const blob = new Blob(sink.chunks, { type: 'application/octet-stream' });
          if (blob.size <= KEEP_BLOB_MAX_BYTES) blobUrl = URL.createObjectURL(blob);
        }
      } else {
        const blob = new Blob(sink.chunks || [], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = sink.meta.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Keep the URL alive (≤250 MB) so the UI can offer a Download button to re-save.
        // Larger blobs are revoked quickly to protect memory on fallback browsers.
        if (blob.size <= KEEP_BLOB_MAX_BYTES) {
          blobUrl = url;
        } else {
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        }
      }
    } catch (e) {
      console.error('finalize write failed', e);
      this.events.onTransfer({
        id, name: sink.meta.name, size: sink.meta.size, progress: 100, speedBps: 0,
        direction: 'in', status: 'error', peerName: sink.meta.from,
      });
      this.sinks.delete(id);
      return { ok: false, blobUrl: null };
    }

    this.events.onTransfer({
      id, name: sink.meta.name, size: sink.meta.size, progress: 100, speedBps: 0,
      direction: 'in', status: ok ? 'done' : 'error', peerName: sink.meta.from,
    });
    this.sinks.delete(id);
    return { ok, blobUrl: ok ? blobUrl : null };
  }
}
