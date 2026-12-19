import { useRef, useState } from 'react';
import type { TransferState } from '../types';

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function fmtSpeed(bps: number) {
  if (bps <= 0) return '—';
  return `${fmtBytes(bps)}/s`;
}

type Props = {
  transfers: TransferState[];
  pinToCloud: boolean;
  onPinToggle: (v: boolean) => void;
  onSendFile: (file: File) => void;
  peerCount: number;
  downloads?: Record<string, string>;
};

export default function FileMesh({ transfers, pinToCloud, onPinToggle, onSendFile, peerCount, downloads }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);

  const onFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach(onSendFile);
  };

  return (
    <section aria-label="FileMesh P2P Transfer Dock" className="relative bg-gradient-to-r from-surface via-primary-container/40 to-success-container/40 border-t border-outline p-gutter-lg flex flex-col gap-gutter-md">
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm">
          <span className="material-symbols-outlined text-body-md text-on-success-container" aria-hidden="true">terminal</span>
          <h2 className="font-headline text-title-md text-on-surface">FileMesh P2P Dock</h2>
          <span className="font-body text-body-sm text-on-surface-variant">1 KB – 2 GB+ direct WebRTC DTLS DataChannels</span>
        </div>
        <label className="inline-flex items-center gap-gutter-sm cursor-pointer">
          <input type="checkbox" checked={pinToCloud} onChange={(e) => onPinToggle(e.target.checked)}
            className="rounded-sm bg-surface-container border-outline-variant text-primary focus:ring-primary" />
          <span className="font-body text-body-sm text-on-surface">Pin ≤ 50 MB to Supabase Cloud</span>
        </label>
      </div>

      <div className="relative z-10 grid grid-cols-1 xl:grid-cols-12 gap-gutter-md items-stretch">
        {/* Drop zone */}
        <div
          className={`xl:col-span-5 rounded-md border border-dashed px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md transition-colors ${drag ? 'border-primary bg-primary-container/60' : 'border-outline bg-gradient-to-br from-primary-container to-success-container'}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
        >
          <div className="flex items-center gap-gutter-md">
            <div className="w-10 h-10 rounded-full bg-surface text-on-success-container border border-outline flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">cloud_upload</span>
            </div>
            <div>
              <p className="font-title text-label-lg text-on-surface">Drop files to stream</p>
              <p className="font-body text-body-sm text-on-surface-variant">64 KB chunks · {peerCount} peer{peerCount === 1 ? '' : 's'} connected</p>
            </div>
          </div>
          <button type="button" onClick={() => inputRef.current?.click()}
            className="px-gutter-md py-gutter-sm rounded-sm bg-primary text-on-primary font-body text-label-lg shrink-0 cursor-pointer hover:opacity-90">
            Select File
          </button>
          <input ref={inputRef} type="file" className="hidden" multiple onChange={(e) => { onFiles(e.target.files); e.target.value=''; }} />
        </div>

        {/* Transfers */}
        <div className="xl:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          {transfers.length === 0 && (
            <div className="rounded-md bg-surface-container border border-outline-variant px-gutter-md py-gutter-sm flex items-center justify-center text-on-surface-variant font-body text-body-sm min-h-[72px] md:col-span-2">
              No transfers yet. Drop a file to stream it P2P.
            </div>
          )}
          {transfers.slice(0, 4).map((t) => (
            <div key={t.id} className="rounded-md bg-surface-container border border-outline-variant px-gutter-md py-gutter-sm flex flex-col justify-between gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-code text-code-sm text-on-surface truncate">
                  {t.direction === 'in' ? '↓ ' : '↑ '}{t.name}
                </span>
                <span className={`font-code text-code-sm tabular-nums ${t.status==='error' ? 'text-on-error-container' : 'text-on-success-container'}`}>
                  {t.status === 'done' ? '✓' : t.status === 'error' ? 'err' : `${Math.round(t.progress)}%`}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-background overflow-hidden">
                <div className="h-full bg-gradient-to-r from-primary via-neon-purple to-secondary rounded-full transition-all" style={{ width: `${t.progress}%` }} />
              </div>
              <div className="flex items-center justify-between font-code text-code-sm text-on-surface-variant tabular-nums gap-gutter-sm">
                <span>{fmtBytes((t.progress/100)*t.size)} / {fmtBytes(t.size)} · {fmtSpeed(t.speedBps)}</span>
                {t.status === 'done' && t.direction === 'in' && downloads?.[t.id] ? (
                  <a href={downloads[t.id]} download={t.name}
                    className="inline-flex items-center gap-1 px-gutter-sm py-gutter-xs rounded-sm bg-primary text-on-primary font-label text-label-sm cursor-pointer hover:opacity-90 shrink-0">
                    <span className="material-symbols-outlined text-body-sm" aria-hidden="true">download</span>
                    Download
                  </a>
                ) : (
                  <span>{t.status === 'done' ? (t.direction === 'in' ? (t.status === 'done' ? 'Verified · Saved ✓' : 'Verified') : 'Sent') : t.status}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
