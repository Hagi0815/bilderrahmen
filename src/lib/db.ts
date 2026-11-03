import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { broadcast } from './events';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const DIRS = {
  originals: path.join(DATA_DIR, 'originals'),
  display: path.join(DATA_DIR, 'display'),
  thumbs: path.join(DATA_DIR, 'thumbs'),
  notify: path.join(DATA_DIR, 'notify'),
};

for (const d of [DATA_DIR, ...Object.values(DIRS)]) fs.mkdirSync(d, { recursive: true });

export type ImageRow = {
  id: string;
  album_id: number | null;
  ext: string;
  width: number;
  height: number;
  taken_at: number | null;
  created_at: number;
  caption: string | null;
  active: number;
  rotation: number;
  rev: number;
  hash: string;
  kind: 'image' | 'video';
  status: 'ready' | 'processing' | 'failed';
  duration: number | null;
};

export type AlbumRow = { id: number; name: string; created_at: number; count?: number };

export type FrameRow = {
  id: number;
  name: string;
  interval_sec: number;
  order_mode: 'shuffle' | 'newest' | 'oldest';
  fit: 'contain' | 'cover';
  show_caption: number;
  night_start: string | null;
  night_end: string | null;
  all_albums: number;
  updated_at: number;
  follow_presence: number;
  show_info: number;
  memories: number;
  pair_portraits: number;
  show_videos: number;
  info_size: number;
  clock_size: number;
  last_seen: number | null;
};

// In dev überlebt die Verbindung Hot-Reloads über globalThis
const g = globalThis as unknown as { __db?: Database.Database };

/** Fügt fehlende Spalten hinzu, damit bestehende Datenbanken weiterlaufen. */
function addColumns(db: Database.Database, table: string, cols: Record<string, string>) {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  for (const [name, def] of Object.entries(cols)) {
    if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }
}

function open() {
  const db = new Database(path.join(DATA_DIR, 'bilderrahmen.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS albums (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS images (
      id TEXT PRIMARY KEY,
      album_id INTEGER REFERENCES albums(id) ON DELETE SET NULL,
      ext TEXT NOT NULL,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      taken_at INTEGER,
      created_at INTEGER NOT NULL,
      caption TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      rotation INTEGER NOT NULL DEFAULT 0,
      rev INTEGER NOT NULL DEFAULT 1,
      hash TEXT NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS idx_images_album ON images(album_id);
    CREATE TABLE IF NOT EXISTS frames (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      interval_sec INTEGER NOT NULL DEFAULT 30,
      order_mode TEXT NOT NULL DEFAULT 'shuffle',
      fit TEXT NOT NULL DEFAULT 'contain',
      show_caption INTEGER NOT NULL DEFAULT 1,
      night_start TEXT,
      night_end TEXT,
      all_albums INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS frame_albums (
      frame_id INTEGER NOT NULL REFERENCES frames(id) ON DELETE CASCADE,
      album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      PRIMARY KEY (frame_id, album_id)
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  addColumns(db, 'images', {
    kind: "TEXT NOT NULL DEFAULT 'image'",
    status: "TEXT NOT NULL DEFAULT 'ready'",
    duration: 'REAL',
  });
  addColumns(db, 'frames', {
    follow_presence: 'INTEGER NOT NULL DEFAULT 0',
    show_info: 'INTEGER NOT NULL DEFAULT 0',
    memories: 'INTEGER NOT NULL DEFAULT 1',
    pair_portraits: 'INTEGER NOT NULL DEFAULT 1',
    show_videos: 'INTEGER NOT NULL DEFAULT 1',
    info_size: 'INTEGER NOT NULL DEFAULT 100',
    clock_size: 'INTEGER NOT NULL DEFAULT 100',
    last_seen: 'INTEGER',
  });

  const frames = db.prepare('SELECT COUNT(*) AS n FROM frames').get() as { n: number };
  if (frames.n === 0) {
    db.prepare('INSERT INTO frames (name, updated_at) VALUES (?, ?)').run('Wohnzimmer', Date.now());
  }
  return db;
}

export function db() {
  if (!g.__db) g.__db = open();
  return g.__db;
}

export function touchFrames() {
  // Rahmen merken über die Playlist-Version, dass sich etwas geändert hat
  db().prepare('UPDATE frames SET updated_at = ?').run(Date.now());
  broadcast({ type: 'playlist' });
}

export function getSetting<T>(key: string, fallback: T): T {
  const row = db().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: unknown) {
  db()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}
