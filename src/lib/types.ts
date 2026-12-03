// Typen für die Client-Seite (spiegeln die API-Antworten)
export type Img = {
  id: string;
  kind: 'image' | 'video';
  status: 'ready' | 'processing' | 'failed';
  duration: number | null;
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
  followPresence: boolean;
  showInfo: boolean;
  memories: boolean;
  pairPortraits: boolean;
  showVideos: boolean;
  infoSize: number;
  clockSize: number;
  version: string;
  status?: FrameStatus;
};

export type FrameStatus = {
  piOnline: boolean;
  displayOnline: boolean;
  problem: string | null;
  lastSeen: number | null;
  health: {
    receivedAt: number;
    uptimeSec: number | null;
    tempC: number | null;
    undervoltageNow: boolean;
    undervoltageSinceBoot: boolean;
    wifiSignal: number | null;
    bootReason: string | null;
    lastAction: string | null;
    lastActionAt: number | null;
  } | null;
};

export type PlaylistItem = {
  id: string;
  kind: 'image' | 'video';
  url: string;
  caption: string | null;
  takenAt: number;
  hasDate: boolean;
  width: number;
  height: number;
  duration: number | null;
};

export type InfoValue = { key: string; label: string; value: string; unit?: string | null };

export type Notification = {
  id: string;
  title: string | null;
  text: string;
  icon: string | null;
  image: string | null;
  live?: string | null; // MJPEG-Livebild /api/live/<id>
  until: number;
  frames: number[] | null;
};

export type FrameState = { nightStart: string | null; nightEnd: string | null; away: boolean };

export type FramePayload = {
  appVersion: string;
  frame: Frame;
  state: FrameState;
  info: InfoValue[];
  notifications: Notification[];
  images: PlaylistItem[];
};

export const fmtDuration = (s: number | null) =>
  s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '';

export const fmtDate = (ms: number | null) =>
  ms ? new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
