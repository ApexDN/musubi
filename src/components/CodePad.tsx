import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { html } from '@codemirror/lang-html';
import { sql } from '@codemirror/lang-sql';
import { LANGUAGES, type LangId } from '../types';

type Props = {
  value: string;
  language: LangId;
  remoteValue: string;
  remoteSender: string;
  mode: 'code' | 'diff';
  onChange: (v: string) => void;
  onLanguageChange: (l: LangId) => void;
  onModeChange: (m: 'code' | 'diff') => void;
  onCopy: () => void;
  fileName: string;
};

function extFor(lang: LangId) {
  return ({ typescript:'ts', javascript:'js', python:'py', cpp:'cpp', java:'java', html:'html', sql:'sql' } as const)[lang];
}

export default function CodePad({
  value, language, remoteValue, remoteSender, mode,
  onChange, onLanguageChange, onModeChange, onCopy, fileName,
}: Props) {
  const extensions = useMemo(() => {
    switch (language) {
      case 'javascript':
      case 'typescript': return [javascript({ typescript: language === 'typescript' })];
      case 'python': return [python()];
      case 'cpp': return [cpp()];
      case 'java': return [java()];
      case 'html': return [html()];
      case 'sql': return [sql()];
      default: return [];
    }
  }, [language]);

  const diff = useMemo(() => {
    const a = remoteValue.split('\n');
    const b = value.split('\n');
    // simple line diff (LCS-lite): mark lines present in one but not other in order
    const rows: Array<{ left?: string; right?: string; kind: 'same'|'add'|'del' }>= [];
    // naive but clear: walk with a simple two-pointer using index maps
    const bIndex = new Map<string, number[]>();
    b.forEach((line, i) => { const arr = bIndex.get(line) || []; arr.push(i); bIndex.set(line, arr); });
    const used = new Set<number>();
    const aMatch: (number|null)[] = Array(a.length).fill(null);
    // greedy forward match
    let bi = 0;
    for (let ai = 0; ai < a.length; ai++) {
      // try to find a[ai] in b from bi onward
      let found = -1;
      for (let j = bi; j < b.length; j++) { if (!used.has(j) && b[j] === a[ai]) { found = j; break; } }
      if (found !== -1) { aMatch[ai] = found; used.add(found); bi = found + 1; }
    }
    // emit
    let ai = 0; bi = 0;
    while (ai < a.length || bi < b.length) {
      if (ai < a.length && aMatch[ai] === null) { rows.push({ left: a[ai], kind: 'del' }); ai++; continue; }
      if (ai < a.length && aMatch[ai] !== null) {
        const target = aMatch[ai] as number;
        while (bi < target) { if (!used.has(bi) || b[bi] !== a[ai]) rows.push({ right: b[bi], kind: 'add' }); bi++; }
        // same
        rows.push({ left: a[ai], right: b[bi], kind: 'same' }); ai++; bi++; continue;
      }
      // remaining b
      if (bi < b.length) { rows.push({ right: b[bi], kind: 'add' }); bi++; }
    }
    const added = rows.filter(r=>r.kind==='add').length;
    const removed = rows.filter(r=>r.kind==='del').length;
    return { rows, added, removed };
  }, [value, remoteValue]);

  return (
    <main className="lg:col-span-9 flex flex-col bg-background min-w-0">
      {/* Tab bar */}
      <div className="bg-surface-container border-b border-outline-variant px-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex items-center min-w-0">
          <div className="px-gutter-md py-gutter-sm bg-background border-r border-outline-variant flex items-center gap-gutter-sm">
            <span className="material-symbols-outlined text-body-md text-on-surface-variant" aria-hidden="true">code</span>
            <span className="font-code text-code-sm text-on-surface truncate">{fileName}.{extFor(language)}</span>
          </div>
          <div className="px-gutter-md py-gutter-sm text-on-surface-variant flex items-center gap-gutter-sm">
            <select
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as LangId)}
              className="bg-transparent font-code text-code-sm text-on-surface-variant outline-none cursor-pointer"
              aria-label="Language"
            >
              {LANGUAGES.map(l => <option key={l.id} value={l.id} className="bg-surface text-on-surface">{l.label}</option>)}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm py-gutter-xs">
          <div className="inline-flex items-center rounded-sm border border-outline-variant bg-surface p-0.5 gap-gutter-xs" role="group" aria-label="Editor view mode">
            <button type="button" onClick={() => onModeChange('code')}
              className={`px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm transition-colors duration-state-change cursor-pointer ${mode==='code' ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface-variant'}`}>
              Code
            </button>
            <button type="button" onClick={() => onModeChange('diff')}
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm transition-colors duration-state-change cursor-pointer ${mode==='diff' ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface-variant'}`}>
              <span className="material-symbols-outlined text-body-sm" aria-hidden="true">difference</span>
              <span>Live Diff</span>
            </button>
          </div>
          <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-surface border border-outline-variant">
            <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden="true"></span>
            <span className="font-code text-code-sm text-on-surface-variant">Realtime Sync</span>
          </span>
          <button type="button" onClick={onCopy} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-surface border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors duration-state-change cursor-pointer">
            <span className="material-symbols-outlined text-body-sm" aria-hidden="true">content_copy</span>
            <span className="font-label text-label-sm">Copy Code</span>
          </button>
        </div>
      </div>

      {/* Editor surface */}
      <div className="relative flex-1 bg-gradient-to-br from-background via-surface to-background px-gutter-lg py-gutter-lg font-code text-code-md leading-relaxed overflow-auto min-h-[320px]">
        {mode === 'diff' ? (
          <div className="relative z-10 w-full flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-lg px-gutter-md py-gutter-xs rounded-sm bg-surface-container border border-outline-variant">
              <div className="flex items-center gap-gutter-sm">
                <span className="material-symbols-outlined text-body-sm text-on-success-container" aria-hidden="true">compare_arrows</span>
                <span className="font-label text-label-sm text-on-surface">Live Diff · {remoteSender || 'Peer'} (Base) → You (Live)</span>
              </div>
              <div className="flex items-center gap-gutter-md font-code text-code-sm tabular-nums">
                <span className="text-on-success-container">+{diff.added} added</span>
                <span className="text-on-error-container">−{diff.removed} removed</span>
              </div>
            </div>
            <div className="flex flex-col font-code text-code-md leading-relaxed">
              {diff.rows.map((r, i) => (
                <div key={i}
                  className={`grid grid-cols-[2.25rem_2.25rem_1.5rem_1fr] gap-x-gutter-sm px-gutter-sm ${
                    r.kind === 'add' ? 'bg-success-container/60 text-on-success-container rounded-sm' :
                    r.kind === 'del' ? 'bg-error-container/55 text-on-error-container rounded-sm' : ''
                  }`}>
                  <span className="text-on-surface-variant select-none text-right tabular-nums">{r.left !== undefined ? i+1 : ''}</span>
                  <span className="text-on-surface-variant select-none text-right tabular-nums">{r.right !== undefined ? i+1 : ''}</span>
                  <span className={`select-none ${r.kind==='same' ? 'text-on-surface-variant' : 'font-bold'}`}>{r.kind==='add'?'+':r.kind==='del'?'−':' '}</span>
                  <span className="whitespace-pre">{r.kind==='del' ? r.left : (r.right ?? r.left ?? '')}</span>
                </div>
              ))}
              {diff.rows.length === 0 && <div className="text-on-surface-variant px-gutter-sm">No differences yet.</div>}
            </div>
          </div>
        ) : (
          <div className="relative z-10 rounded-sm overflow-hidden border border-outline-variant">
            <CodeMirror
              value={value}
              height="420px"
              theme="dark"
              extensions={extensions}
              onChange={(v) => onChange(v)}
              basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: true }}
            />
          </div>
        )}
      </div>
    </main>
  );
}
