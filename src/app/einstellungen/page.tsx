'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { Album, Frame } from '@/lib/types';

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

export default function SettingsPage() {
  const [albums, setAlbums] = useState<Album[]>([]);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [newAlbum, setNewAlbum] = useState('');
  const [origin, setOrigin] = useState('');

  const load = useCallback(async () => {
    const [a, f] = await Promise.all([
      fetch('/api/albums').then((r) => r.json()),
      fetch('/api/frames').then((r) => r.json()),
    ]);
    setAlbums(a.albums);
    setFrames(f);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    load();
  }, [load]);

  async function addAlbum(e: React.FormEvent) {
    e.preventDefault();
    if (!newAlbum.trim()) return;
    await send('/api/albums', 'POST', { name: newAlbum });
    setNewAlbum('');
    load();
  }

  async function renameAlbum(a: Album) {
    const name = prompt('Neuer Name', a.name);
    if (name?.trim()) {
      await send(`/api/albums/${a.id}`, 'PATCH', { name });
      load();
    }
  }

  async function deleteAlbum(a: Album) {
    if (!confirm(`Album „${a.name}“ löschen? Die Bilder bleiben erhalten und landen in „Ohne Album“.`)) return;
    await send(`/api/albums/${a.id}`, 'DELETE');
    load();
  }

  async function addFrame() {
    await send('/api/frames', 'POST', { name: `Rahmen ${frames.length + 1}` });
    load();
  }

  return (
    <>
      <header className="top">
        <Link href="/" className="iconbtn" aria-label="Zurück">
          ←
        </Link>
        <h1>Einstellungen</h1>
      </header>

      <div className="page">
        <div className="section-title">Alben</div>
        <div className="card">
          {albums.length === 0 && <p className="hint">Noch keine Alben. Bilder ohne Album werden trotzdem angezeigt.</p>}
          {albums.map((a) => (
            <div className="list-item" key={a.id}>
              <div className="grow">
                {a.name} <span className="hint">· {a.count} Bilder</span>
              </div>
              <button className="iconbtn" aria-label="Umbenennen" onClick={() => renameAlbum(a)}>
                ✎
              </button>
              <button className="iconbtn" aria-label="Löschen" onClick={() => deleteAlbum(a)}>
                ✕
              </button>
            </div>
          ))}
          <form className="row" style={{ marginTop: 12 }} onSubmit={addAlbum}>
            <input
              className="input"
              placeholder="Neues Album"
              value={newAlbum}
              maxLength={60}
              onChange={(e) => setNewAlbum(e.target.value)}
            />
            <button className="btn primary" style={{ flex: 'none' }}>
              Anlegen
            </button>
          </form>
        </div>

        <div className="section-title">Bildschirme</div>
        {frames.map((f) => (
          <FrameCard key={f.id + f.version} frame={f} albums={albums} origin={origin} onChange={load} />
        ))}
        <button className="btn" style={{ width: '100%' }} onClick={addFrame}>
          ＋ Weiteren Bildschirm anlegen
        </button>
      </div>
    </>
  );
}

const SIZES: [number, string][] = [
  [80, 'Klein'],
  [100, 'Normal'],
  [130, 'Groß'],
  [160, 'Sehr groß'],
  [200, 'Riesig'],
];

function SizeSelect(props: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select className="select" value={props.value} onChange={(e) => props.onChange(Number(e.target.value))}>
        {SIZES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
        {!SIZES.some(([v]) => v === props.value) && <option value={props.value}>{props.value} %</option>}
      </select>
    </label>
  );
}

const ago = (ms: number | null) => {
  if (!ms) return 'nie';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 90) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  return new Date(ms).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

function StatusLine({ s }: { s: NonNullable<Frame['status']> }) {
  const h = s.health;
  const ok = s.displayOnline && !s.problem;
  const parts: string[] = [];
  if (h && s.piOnline) {
    if (h.tempC !== null) parts.push(`${Math.round(h.tempC)} °C`);
    if (h.wifiSignal !== null) parts.push(`WLAN ${h.wifiSignal} %`);
    if (h.uptimeSec !== null) parts.push(`läuft seit ${h.uptimeSec < 86400 ? Math.round(h.uptimeSec / 3600) + ' Std.' : Math.round(h.uptimeSec / 86400) + ' Tagen'}`);
  }
  return (
    <div className="status-line">
      <span className={`dot ${ok ? 'ok' : s.displayOnline || s.piOnline ? 'warn' : 'bad'}`} />
      <div>
        <b>{s.problem ?? (s.displayOnline ? 'Online' : 'Offline')}</b>
        {!s.displayOnline && <> · zuletzt {ago(s.lastSeen)}</>}
        {parts.length > 0 && <span className="hint"> · {parts.join(' · ')}</span>}
        {!h && <div className="hint">Watchdog auf dem Pi noch nicht eingerichtet</div>}
        {h?.bootReason === 'watchdog' && <div className="hint">Letzter Neustart durch den Watchdog</div>}
        {h?.lastAction && <div className="hint">Selbstheilung {ago(h.lastActionAt)}: {h.lastAction}</div>}
      </div>
    </div>
  );
}

function Toggle(props: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <span>
        {props.label}
        {props.hint && (
          <>
            <br />
            <span className="hint">{props.hint}</span>
          </>
        )}
      </span>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
    </label>
  );
}

function FrameCard(props: { frame: Frame; albums: Album[]; origin: string; onChange: () => void }) {
  const [f, setF] = useState(props.frame);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(props.frame);
  const set = <K extends keyof Frame>(k: K, v: Frame[K]) => setF((x) => ({ ...x, [k]: v }));
  const url = `${props.origin}/frame/${f.id}`;

  async function save() {
    setSaving(true);
    await send(`/api/frames/${f.id}`, 'PATCH', f);
    setSaving(false);
    props.onChange();
  }

  async function remove() {
    if (!confirm(`Bildschirm „${f.name}“ löschen?`)) return;
    await send(`/api/frames/${f.id}`, 'DELETE');
    props.onChange();
  }

  const toggleAlbum = (id: number) =>
    set('albumIds', f.albumIds.includes(id) ? f.albumIds.filter((x) => x !== id) : [...f.albumIds, id]);

  return (
    <div className="card">
      <label className="field">
        <span>Name</span>
        <input className="input" value={f.name} maxLength={40} onChange={(e) => set('name', e.target.value)} />
      </label>

      {f.status && <StatusLine s={f.status} />}

      <div className="field">
        <span>Adresse für den Raspberry Pi</span>
        <a className="url" href={`/frame/${f.id}`} target="_blank" rel="noreferrer">
          {url}
        </a>
      </div>

      <div className="row">
        <label className="field">
          <span>Wechsel alle (Sek.)</span>
          <input
            className="input"
            type="number"
            min={5}
            max={3600}
            value={f.intervalSec}
            onChange={(e) => set('intervalSec', Number(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Reihenfolge</span>
          <select className="select" value={f.orderMode} onChange={(e) => set('orderMode', e.target.value as Frame['orderMode'])}>
            <option value="shuffle">Zufällig</option>
            <option value="newest">Neueste zuerst</option>
            <option value="oldest">Älteste zuerst</option>
          </select>
        </label>
      </div>

      <label className="field">
        <span>Bildausschnitt</span>
        <select className="select" value={f.fit} onChange={(e) => set('fit', e.target.value as Frame['fit'])}>
          <option value="contain">Ganzes Bild (schwarze Ränder)</option>
          <option value="cover">Bildschirm füllen (Ränder abschneiden)</option>
        </select>
      </label>

      <Toggle label="Bildunterschrift & Datum zeigen" checked={f.showCaption} onChange={(v) => set('showCaption', v)} />
      <Toggle
        label="Info-Leiste (Uhr & Werte aus IP-Symcon)"
        checked={f.showInfo}
        onChange={(v) => set('showInfo', v)}
      />
      {f.showInfo && (
        <div className="row">
          <SizeSelect label="Größe Uhr & Datum" value={f.clockSize} onChange={(v) => set('clockSize', v)} />
          <SizeSelect label="Größe Werte" value={f.infoSize} onChange={(v) => set('infoSize', v)} />
        </div>
      )}
      <Toggle label="„Heute vor X Jahren“ einstreuen" checked={f.memories} onChange={(v) => set('memories', v)} />
      <Toggle
        label="Hochformat-Bilder paarweise zeigen"
        hint="nur auf Querformat-Bildschirmen"
        checked={f.pairPortraits}
        onChange={(v) => set('pairPortraits', v)}
      />
      <Toggle label="Videos abspielen" checked={f.showVideos} onChange={(v) => set('showVideos', v)} />
      <Toggle
        label="Bei Abwesenheit ausschalten"
        hint="Anwesenheit kommt aus IP-Symcon"
        checked={f.followPresence}
        onChange={(v) => set('followPresence', v)}
      />

      <div className="row">
        <label className="field">
          <span>Nachtruhe ab</span>
          <input
            className="input"
            type="time"
            value={f.nightStart ?? ''}
            onChange={(e) => set('nightStart', e.target.value || null)}
          />
        </label>
        <label className="field">
          <span>bis</span>
          <input
            className="input"
            type="time"
            value={f.nightEnd ?? ''}
            onChange={(e) => set('nightEnd', e.target.value || null)}
          />
        </label>
      </div>

      <Toggle label="Alle Alben zeigen" checked={f.allAlbums} onChange={(v) => set('allAlbums', v)} />
      {!f.allAlbums && (
        <div className="checks" style={{ marginBottom: 14 }}>
          {props.albums.length === 0 && <span className="hint">Lege zuerst ein Album an.</span>}
          {props.albums.map((a) => (
            <label key={a.id}>
              <input type="checkbox" checked={f.albumIds.includes(a.id)} onChange={() => toggleAlbum(a.id)} />
              {a.name}
            </label>
          ))}
        </div>
      )}

      <div className="row">
        <button className="btn danger" onClick={remove}>
          Löschen
        </button>
        <button className="btn primary" disabled={!dirty || saving} onClick={save}>
          {saving ? 'Speichert …' : 'Speichern'}
        </button>
      </div>
    </div>
  );
}
