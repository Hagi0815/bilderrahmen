'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import RegisterSW from './RegisterSW';
import { fmtDate, fmtDuration, type Album, type Img } from '@/lib/types';

type Filter = 'all' | 'none' | number;

export default function AdminPage() {
  const [images, setImages] = useState<Img[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [unsorted, setUnsorted] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Img | null>(null);
  const [toast, setToast] = useState<{ text: string; progress?: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();

  const showToast = (text: string, ms = 3500) => {
    clearTimeout(toastTimer.current);
    setToast({ text });
    toastTimer.current = setTimeout(() => setToast(null), ms);
  };

  const load = useCallback(async () => {
    const q = filter === 'all' ? '' : `?album=${filter}`;
    const [imgs, al] = await Promise.all([
      fetch(`/api/images${q}`).then((r) => r.json()),
      fetch('/api/albums').then((r) => r.json()),
    ]);
    setImages(imgs);
    setAlbums(al.albums);
    setUnsorted(al.unsorted);
    setLoaded(true);
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  // Solange Videos verarbeitet werden, regelmäßig nachsehen
  const processing = images.some((i) => i.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [processing, load]);

  // Rückmeldung nach dem Teilen aus der Galerie (/share-target leitet hierher um)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (!p.has('shared')) return;
    const parts = [`${p.get('shared')} Bild(er) hinzugefügt`];
    if (Number(p.get('dupes'))) parts.push(`${p.get('dupes')} schon vorhanden`);
    if (Number(p.get('failed'))) parts.push(`${p.get('failed')} fehlgeschlagen`);
    showToast(parts.join(' · '), 5000);
    window.history.replaceState(null, '', '/');
  }, []);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    clearTimeout(toastTimer.current);
    const list = Array.from(files);
    const albumId = typeof filter === 'number' ? filter : '';
    let added = 0, dupes = 0;
    const failed: string[] = [];

    // Einzeln hochladen: zuverlässiger im WLAN und mit echter Fortschrittsanzeige
    for (let i = 0; i < list.length; i++) {
      const fd = new FormData();
      fd.append('files', list[i]);
      fd.append('albumId', String(albumId));
      try {
        const res = await xhrUpload(fd, (p) =>
          setToast({ text: `Lade hoch: ${i + 1} von ${list.length}`, progress: (i + p) / list.length })
        );
        added += res.added ?? 0;
        dupes += res.duplicates ?? 0;
        failed.push(...(res.failed ?? []));
      } catch {
        failed.push(`${list[i].name}: Verbindung fehlgeschlagen`);
      }
    }
    setUploading(false);
    if (fileInput.current) fileInput.current.value = '';
    let msg = `${added} Bild(er) hinzugefügt`;
    if (dupes) msg += ` · ${dupes} schon vorhanden`;
    if (failed.length) msg += ` · Fehler: ${failed.join('; ')}`;
    showToast(msg, failed.length ? 8000 : 3500);
    load();
  }

  async function patch(img: Img, body: Record<string, unknown>) {
    const res = await fetch(`/api/images/${img.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return showToast('Speichern fehlgeschlagen');
    const updated: Img = await res.json();
    setImages((xs) => xs.map((x) => (x.id === updated.id ? updated : x)));
    setSelected(updated);
    if ('albumId' in body) load();
  }

  async function remove(img: Img) {
    if (!confirm('Bild endgültig löschen?')) return;
    await fetch(`/api/images/${img.id}`, { method: 'DELETE' });
    setSelected(null);
    load();
  }

  const albumName = (id: number | null) => albums.find((a) => a.id === id)?.name;

  return (
    <>
      <RegisterSW />
      <header className="top">
        <h1>
          Bilder<span>rahmen</span>
        </h1>
        <Link href="/einstellungen" className="iconbtn" aria-label="Einstellungen">
          ⚙︎
        </Link>
      </header>

      <nav className="chips">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
          Alle
        </Chip>
        {albums.map((a) => (
          <Chip key={a.id} active={filter === a.id} onClick={() => setFilter(a.id)}>
            {a.name}
            <small>{a.count}</small>
          </Chip>
        ))}
        {unsorted > 0 && (
          <Chip active={filter === 'none'} onClick={() => setFilter('none')}>
            Ohne Album<small>{unsorted}</small>
          </Chip>
        )}
      </nav>

      {loaded && images.length === 0 ? (
        <div className="empty">
          <b>Noch keine Bilder</b>
          Tippe auf „Hinzufügen“ oder teile Fotos direkt aus der Galerie.
        </div>
      ) : (
        <main className="grid">
          {images.map((img) => (
            <button key={img.id} className={`tile${img.active ? '' : ' off'}`} onClick={() => setSelected(img)}>
              {img.status === 'ready' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={img.thumb} alt={img.caption ?? ''} loading="lazy" decoding="async" />
              ) : (
                <span className="tile-wait">{img.status === 'processing' ? 'Video wird\nvorbereitet …' : 'Video\nfehlerhaft'}</span>
              )}
              {img.kind === 'video' && img.status === 'ready' && (
                <span className="badge right">▶ {fmtDuration(img.duration)}</span>
              )}
              {!img.active && <span className="badge">aus</span>}
            </button>
          ))}
        </main>
      )}

      <input
        ref={fileInput}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => upload(e.target.files)}
      />
      <button className="fab" disabled={uploading} onClick={() => fileInput.current?.click()}>
        <span style={{ fontSize: 20, lineHeight: 1 }}>＋</span> {uploading ? 'Lädt …' : 'Hinzufügen'}
      </button>

      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.progress !== undefined && (
            <div className="progress">
              <i style={{ width: `${Math.round(toast.progress * 100)}%` }} />
            </div>
          )}
        </div>
      )}

      {selected && (
        <ImageSheet
          key={selected.id}
          img={selected}
          albums={albums}
          albumName={albumName(selected.albumId)}
          onClose={() => setSelected(null)}
          onPatch={(b) => patch(selected, b)}
          onDelete={() => remove(selected)}
        />
      )}
    </>
  );
}

function Chip(props: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className="chip" aria-pressed={props.active} onClick={props.onClick}>
      {props.children}
    </button>
  );
}

function ImageSheet(props: {
  img: Img;
  albums: Album[];
  albumName?: string;
  onClose: () => void;
  onPatch: (b: Record<string, unknown>) => Promise<void>;
  onDelete: () => void;
}) {
  const { img } = props;
  const [caption, setCaption] = useState(img.caption ?? '');
  const [busy, setBusy] = useState(false);

  const run = async (b: Record<string, unknown>) => {
    setBusy(true);
    await props.onPatch(b);
    setBusy(false);
  };

  return (
    <>
      <div className="backdrop" onClick={props.onClose} />
      <section className="sheet" role="dialog" aria-label="Bild bearbeiten">
        <div className="grip" />
        {img.kind === 'video' ? (
          img.status === 'ready' ? (
            <video className="preview" src={img.display} poster={img.thumb} controls muted playsInline />
          ) : (
            <div className="preview tile-wait" style={{ height: 200 }}>
              {img.status === 'processing' ? 'Video wird vorbereitet …' : 'Video konnte nicht umgewandelt werden'}
            </div>
          )
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="preview" src={img.display} alt="" />
        )}
        <div className="meta">
          {img.takenAt ? `Aufgenommen am ${fmtDate(img.takenAt)}` : `Hinzugefügt am ${fmtDate(img.createdAt)}`}
          {' · '}
          {img.width}×{img.height}
          {img.kind === 'video' && ` · Video ${fmtDuration(img.duration)}`}
        </div>

        <div className="switch">
          <span>Im Rahmen anzeigen</span>
          <input type="checkbox" checked={img.active} disabled={busy} onChange={(e) => run({ active: e.target.checked })} />
        </div>

        <label className="field">
          <span>Bildunterschrift</span>
          <input
            className="input"
            value={caption}
            maxLength={200}
            placeholder="z. B. Sommerurlaub am Gardasee"
            onChange={(e) => setCaption(e.target.value)}
            onBlur={() => caption !== (img.caption ?? '') && run({ caption })}
          />
        </label>

        <label className="field">
          <span>Album</span>
          <select
            className="select"
            value={img.albumId ?? ''}
            disabled={busy}
            onChange={(e) => run({ albumId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Ohne Album</option>
            {props.albums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>

        {img.kind === 'image' && (
          <div className="row" style={{ marginBottom: 10 }}>
            <button className="btn" disabled={busy} onClick={() => run({ rotate: -90 })}>
              ⟲ Links drehen
            </button>
            <button className="btn" disabled={busy} onClick={() => run({ rotate: 90 })}>
              Rechts drehen ⟳
            </button>
          </div>
        )}
        <div className="row">
          <button className="btn danger" disabled={busy} onClick={props.onDelete}>
            Löschen
          </button>
          <button className="btn primary" onClick={props.onClose}>
            Fertig
          </button>
        </div>
      </section>
    </>
  );
}

function xhrUpload(fd: FormData, onProgress: (p: number) => void) {
  return new Promise<{ added?: number; duplicates?: number; failed?: string[] }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/images');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText));
      } catch {
        reject(new Error('Ungültige Antwort'));
      }
    };
    xhr.onerror = () => reject(new Error('Netzwerkfehler'));
    xhr.send(fd);
  });
}
