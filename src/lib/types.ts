// Typen für die Client-Seite (spiegeln die API-Antworten)
export type Img = {
  id: string;
  albumId: number | null;
  caption: string | null;
  active: boolean;
  takenAt: number | null;
  createdAt: number;
  width: number;
  height: number;
  thumb: string;
  display: string;
};

export type Album = { id: number; name: string; count: number };

export type Frame = {
  id: number;
  name: string;
  intervalSec: number;
  orderMode: 'shuffle' | 'newest' | 'oldest';
  fit: 'contain' | 'cover';
  showCaption: boolean;
  nightStart: string | null;
  nightEnd: string | null;
  allAlbums: boolean;
  albumIds: number[];
  version: string;
};

export type PlaylistItem = { id: string; url: string; caption: string | null; takenAt: number };

export const fmtDate = (ms: number | null) =>
  ms ? new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
