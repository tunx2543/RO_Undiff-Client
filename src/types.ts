export type ClientCategory =
  | 'Ragexe'
  | 'RagexeRE'
  | 'Sakexe/Hexed'
  | 'Sakexe/Un-Hexed'
  | 'XRay'
  | 'Patcher';

export interface ClientArchiveItem {
  id: string;
  name: string;
  relativePath: string;
  category: ClientCategory;
  year: string;
  date: string;
  ext: string;
  sizeBytes: number;
  status: 'Un-Diffed' | 'Hexed' | 'XRay' | 'Diff Script' | 'Patcher';
  loginBg?: 'OLD' | 'NEW' | 'BLACK';
  slots?: string;
  packetVer?: string;
  notes?: string;
}

export interface DiffByteChange {
  offsetHex: string;
  offsetDec: number;
  oldByte: number;
  newByte: number;
}

export interface DiffPatchEntry {
  id: string;
  label: string;
  rawName: string;
  category: string;
  groupId: string | null;
  recommended: boolean;
  bytes: DiffByteChange[];
}

export interface ParsedDiffFile {
  relativePath: string;
  name: string;
  ocrc: string;
  blurb: string;
  totalByteChanges: number;
  patches: DiffPatchEntry[];
}

export interface GuideDoc {
  id: string;
  title: string;
  path: string;
  content: string;
}
