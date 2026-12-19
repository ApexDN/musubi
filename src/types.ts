export type PeerInfo = {
  id: string;
  name: string;
  peerId: string;
  role: 'Host' | 'Guest';
  status: string;
  color: string;
};

export type HistoryKind = 'code' | 'file_p2p' | 'file_cloud';

export type HistoryItem = {
  id: string;
  room_code: string;
  sender_name: string;
  item_type: HistoryKind;
  title: string;
  language?: string | null;
  content?: string | null;
  file_size?: number | null;
  storage_path?: string | null;
  created_at: string;
};

export type FileMeta = {
  type: 'file-meta';
  id: string;
  name: string;
  size: number;
  from: string;
};

export type FileChunk = {
  type: 'file-chunk';
  id: string;
  chunk: ArrayBuffer;
};

export type FileDone = {
  type: 'file-done';
  id: string;
  size: number;
};

export type WireMessage = FileMeta | FileChunk | FileDone;

export type TransferState = {
  id: string;
  name: string;
  size: number;
  progress: number; // 0-100
  speedBps: number;
  direction: 'in' | 'out';
  status: 'transferring' | 'done' | 'error' | 'verifying';
  peerName?: string;
};

export const LANGUAGES = [
  { id: 'typescript', label: 'TS', cm: 'javascript' },
  { id: 'javascript', label: 'JS', cm: 'javascript' },
  { id: 'python', label: 'PY', cm: 'python' },
  { id: 'cpp', label: 'C++', cm: 'cpp' },
  { id: 'java', label: 'Java', cm: 'java' },
  { id: 'html', label: 'HTML', cm: 'html' },
  { id: 'sql', label: 'SQL', cm: 'sql' },
] as const;

export type LangId = (typeof LANGUAGES)[number]['id'];
