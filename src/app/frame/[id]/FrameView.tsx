'use client';

import { useEffect, useRef, useState } from 'react';
import type { Frame, FramePayload, FrameState, InfoValue, Notification, PlaylistItem } from '@/lib/types';
import styles from './frame.module.css';

const FALLBACK_POLL_MS = 5 * 60_000; // Live-Updates kommen per SSE, Polling nur als Rückfallebene
const RELOAD_AFTER_MS = 12 * 60 * 60_000; // Chromium auf dem Pi regelmäßig frisch starten
const MEMORY_EVERY = 3; // jedes 3. Bild ist eine Erinnerung ("Heute vor X Jahren"), wenn vorhanden
const MAX_VIDEO_MS = 90_000;

type Slide = { key: number; items: PlaylistItem[]; memoryYears?: number };

// ---------- Hilfsfunktionen ----------
function isNight(s: FrameState | null, now = new Date()) {
  if (!s?.nightStart || !s?.nightEnd) return false;
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const n = now.getHours() * 60 + now.getMinutes();
  const a = toMin(s.nightStart);
  const b = toMin(s.nightEnd);
  return a < b ? n >= a && n < b : n >= a || n < b; // auch über Mitternacht
}

function shuffle<T>(list: T[]) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function ordered(items: PlaylistItem[], mode: Frame['orderMode'], avoidFirst?: string) {
  const list = [...items];
  if (mode === 'newest') return list.sort((a, b) => b.takenAt - a.takenAt);
  if (mode === 'oldest') return list.sort((a, b) => a.takenAt - b.takenAt);
  shuffle(list);
  if (list.length > 1 && list[0].id === avoidFirst) list.push(list.shift()!);
  return list;
}

const isPortrait = (i: PlaylistItem) => i.kind === 'image' && i.height > i.width * 1.05;

function memoryYears(i: PlaylistItem, now = new Date()) {
  if (!i.hasDate) return 0;
  const d = new Date(i.takenAt);
  if (d.getDate() !== now.getDate() || d.getMonth() !== now.getMonth()) return 0;
  return Math.max(0, now.getFullYear() - d.getFullYear());
}

const fmtMonth = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });

function preloadImage(url: string) {
  const img = new Image();
  img.src = url;
  return img.decode();
}

function preloadVideo(url: string) {
  return new Promise<void>((resolve, reject) => {
    const v = document.createElement('video');
    const t = setTimeout(() => done(new Error('timeout')), 15_000);
    const done = (err?: Error) => {
      clearTimeout(t);
      v.removeAttribute('src');
      v.load();
      err ? reject(err) : resolve();
    };
    v.muted = true;
    v.preload = 'auto';
    v.oncanplay = () => done();
    v.onerror = () => done(new Error('video'));
    v.src = url;
  });
}

// ---------- Komponente ----------
export default function FrameView({ id }: { id: number }) {
  const [layers, setLayers] = useState<[Slide | null, Slide | null]>([null, null]);
  const [front, setFront] = useState(0);
  const [dark, setDark] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [info, setInfo] = useState<InfoValue[]>([]);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [now, setNow] = useState(() => new Date());

  const frameRef = useRef<Frame | null>(null);
  const stateRef = useRef<FrameState | null>(null);
  const itemsRef = useRef<PlaylistItem[]>([]);
  const queueRef = useRef<PlaylistItem[]>([]);
  const currentRef = useRef<string[]>([]);
  const frontRef = useRef(0);
  const keyRef = useRef(0);
  const countRef = useRef(0);
  const memIdxRef = useRef(0);
  const versionRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const stepRef = useRef<() => void>(() => {});
  const fetchRef = useRef<() => void>(() => {});
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([null, null]);

  // Uhr für Info-Leiste und Ablauf der Hinweise
  useEffect(() => {
    const t = setInterval(() => {
      setNow(new Date());
      setNotes((ns) => {
        const keep = ns.filter((n) => n.until > Date.now());
        return keep.length === ns.length ? ns : keep;
      });
    }, 5_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let stopped = false;
    const startedAt = Date.now();

    const schedule = (ms: number) => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => stepRef.current(), ms);
    };

    const isDark = () => isNight(stateRef.current) || !!stateRef.current?.away;

    async function fetchPlaylist() {
      try {
        const res = await fetch(`/api/frames/${id}/playlist`, { cache: 'no-store' });
        if (res.status === 404) {
          setMessage(`Bildschirm ${id} existiert nicht – bitte in den Einstellungen anlegen.`);
          return;
        }
        const data: FramePayload = await res.json();

        // Nach einem Server-Update die neue Version laden
        if (versionRef.current && data.appVersion !== versionRef.current) {
          setTimeout(() => window.location.reload(), 1500);
          return;
        }
        versionRef.current = data.appVersion;

        const prevIds = new Set(itemsRef.current.map((i) => i.id));
        const ids = new Set(data.images.map((i) => i.id));
        const firstLoad = frameRef.current === null;
        const modeChanged = frameRef.current?.orderMode !== data.frame.orderMode;
        const wasDark = isDark();

        frameRef.current = data.frame;
        stateRef.current = data.state;
        itemsRef.current = data.images;
        setFrame(data.frame);
        setInfo(data.info);
        setNotes(data.notifications);

        if (modeChanged) {
          queueRef.current = [];
        } else {
          // Gelöschte/deaktivierte raus, neu hinzugefügte Bilder als Nächstes zeigen
          const fresh = data.images.filter((i) => !prevIds.has(i.id));
          queueRef.current = [...fresh, ...queueRef.current.filter((i) => ids.has(i.id) && !fresh.includes(i))];
        }

        const currentGone = currentRef.current.some((c) => !ids.has(c));
        if (firstLoad || currentGone || (!currentRef.current.length && data.images.length) || wasDark !== isDark()) {
          stepRef.current();
        }
      } catch {
        // Server kurz weg: einfach mit dem Bekannten weitermachen
      }
    }
    fetchRef.current = fetchPlaylist;

    function takeNext(): PlaylistItem | null {
      const items = itemsRef.current;
      if (!items.length) return null;
      if (!queueRef.current.length) {
        queueRef.current = ordered(items, frameRef.current?.orderMode ?? 'shuffle', currentRef.current[0]);
      }
      return queueRef.current.shift()!;
    }

    function buildSlide(): Omit<Slide, 'key'> | null {
      const f = frameRef.current;
      const items = itemsRef.current;
      countRef.current++;

      // "Heute vor X Jahren"
      if (f?.memories && countRef.current % MEMORY_EVERY === 0) {
        const mem = items.filter((i) => memoryYears(i) > 0);
        if (mem.length) {
          const item = mem[memIdxRef.current++ % mem.length];
          return { items: [item], memoryYears: memoryYears(item) };
        }
      }

      const item = takeNext();
      if (!item) return null;

      // Zwei Hochformat-Bilder nebeneinander auf einem Querformat-Bildschirm
      const landscape = window.innerWidth > window.innerHeight;
      if (f?.pairPortraits && landscape && isPortrait(item)) {
        const qi = queueRef.current.findIndex(isPortrait);
        let partner: PlaylistItem | undefined;
        if (qi >= 0) partner = queueRef.current.splice(qi, 1)[0];
        else {
          const others = items.filter((i) => isPortrait(i) && i.id !== item.id);
          partner = others[Math.floor(Math.random() * others.length)];
        }
        if (partner) return { items: [item, partner] };
      }
      return { items: [item] };
    }

    stepRef.current = async () => {
      if (stopped) return;
      clearTimeout(timerRef.current);
      const f = frameRef.current;
      const interval = (f?.intervalSec ?? 30) * 1000;

      if (isDark()) {
        setDark(true);
        videoRefs.current.forEach((v) => v?.pause());
        currentRef.current = [];
        return schedule(30_000);
      }
      setDark(false);

      if (Date.now() - startedAt > RELOAD_AFTER_MS) {
        window.location.reload();
        return;
      }

      const next = buildSlide();
      if (!next) {
        setLayers([null, null]);
        currentRef.current = [];
        setMessage((m) => m ?? 'Noch keine Bilder – einfach übers Handy hinzufügen.');
        return schedule(15_000);
      }
      setMessage(null);

      const ids = next.items.map((i) => i.id);
      if (itemsRef.current.length === 1 && ids.join() === currentRef.current.join() && next.items[0].kind === 'image') {
        return schedule(interval);
      }

      try {
        // Erst vollständig laden, dann überblenden -> kein Ruckeln
        await Promise.all(next.items.map((i) => (i.kind === 'video' ? preloadVideo(i.url) : preloadImage(i.url))));
      } catch {
        return schedule(2_000); // kaputt/nicht erreichbar -> nächstes
      }
      if (stopped) return;

      const back = 1 - frontRef.current;
      const slide: Slide = { ...next, key: ++keyRef.current };
      setLayers((prev) => {
        const l = [...prev] as [Slide | null, Slide | null];
        l[back] = slide;
        return l;
      });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          videoRefs.current[frontRef.current]?.pause();
          frontRef.current = back;
          setFront(back);
          const v = videoRefs.current[back];
          if (v && slide.items[0].kind === 'video') {
            v.currentTime = 0;
            v.play().catch(() => {});
          }
        })
      );
      currentRef.current = ids;

      if (slide.items[0].kind === 'video') {
        // Video komplett abspielen (onEnded springt weiter), Sicherheitsnetz per Timer
        const ms = Math.min(MAX_VIDEO_MS, ((slide.items[0].duration ?? 30) + 3) * 1000);
        schedule(Math.max(ms, 5_000));
      } else {
        schedule(interval);
      }
    };

    // ---------- Live-Ereignisse ----------
    let es: EventSource | null = null;
    let refetch: ReturnType<typeof setTimeout> | undefined;
    function connect() {
      es = new EventSource(`/api/frames/${id}/events`);
      es.onmessage = (msg) => {
        let e: { type: string; [k: string]: unknown };
        try {
          e = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (e.type === 'hello' && frameRef.current) {
          // nach Verbindungsabbruch: verpasste Änderungen nachholen
          fetchPlaylist();
        } else if (e.type === 'playlist') {
          clearTimeout(refetch);
          refetch = setTimeout(fetchPlaylist, 800);
        } else if (e.type === 'info') {
          setInfo(e.info as InfoValue[]);
        } else if (e.type === 'notify') {
          const n = e.notification as Notification;
          setNotes((ns) => (n.id === 'clear' ? [] : [...ns.filter((x) => x.id !== n.id), n]));
        } else if (e.type === 'presence') {
          if (!stateRef.current) return;
          const wasDark = isDark();
          stateRef.current = { ...stateRef.current, away: !!frameRef.current?.followPresence && !e.present };
          if (wasDark !== isDark()) stepRef.current();
        }
      };
      // EventSource verbindet sich selbst neu
    }

    fetchPlaylist();
    connect();
    const poll = setInterval(fetchPlaylist, FALLBACK_POLL_MS);
    // Herzschlag: zeigt dem Watchdog auf dem Pi, dass die Seite noch reagiert
    const alive = () => fetch(`/api/frames/${id}/alive`, { method: 'POST', cache: 'no-store' }).catch(() => {});
    alive();
    const heartbeat = setInterval(alive, 60_000);
    return () => {
      stopped = true;
      es?.close();
      clearInterval(poll);
      clearInterval(heartbeat);
      clearTimeout(refetch);
      clearTimeout(timerRef.current);
    };
  }, [id]);

  const fit = frame?.fit ?? 'contain';
  const note = notes.length ? notes[notes.length - 1] : null;

  return (
    <div className={styles.stage} data-frame>
      {layers.map((slide, i) =>
        slide ? (
          <div
            key={i}
            className={`${styles.layer} ${slide.items.length > 1 ? styles.pair : ''}`}
            style={{ opacity: !dark && front === i ? 1 : 0 }}
            aria-hidden={front !== i}
          >
            {slide.items.map((item) => (
              <figure key={slide.key + item.id} className={styles.cell}>
                {item.kind === 'video' ? (
                  <video
                    ref={(el) => {
                      videoRefs.current[i] = el;
                    }}
                    className={styles.img}
                    style={{ objectFit: fit }}
                    src={item.url}
                    muted
                    playsInline
                    preload="auto"
                    onEnded={() => front === i && stepRef.current()}
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.url} alt="" className={styles.img} style={{ objectFit: fit }} />
                )}
                {(frame?.showCaption || slide.memoryYears) && (
                  <figcaption className={styles.caption}>
                    {slide.memoryYears ? (
                      <span className={styles.memory}>
                        Heute vor {slide.memoryYears} {slide.memoryYears === 1 ? 'Jahr' : 'Jahren'}
                      </span>
                    ) : null}
                    {frame?.showCaption && item.caption && <span className={styles.captionText}>{item.caption}</span>}
                    {frame?.showCaption && <span className={styles.date}>{fmtMonth(item.takenAt)}</span>}
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        ) : null
      )}

      {frame?.showInfo && !dark && (
        <aside className={styles.info} style={{ '--info-scale': (frame.infoSize ?? 100) / 100, '--clock-scale': (frame.clockSize ?? 100) / 100 } as React.CSSProperties}>
          <div className={styles.clock}>{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div>
          <div className={styles.today}>
            {now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          {info.map((v) => (
            <div key={v.key} className={styles.value}>
              {v.label && <span className={styles.valueLabel}>{v.label}</span>}
              <span>
                {v.value}
                {v.unit ? ` ${v.unit}` : ''}
              </span>
            </div>
          ))}
        </aside>
      )}

      {note && (
        <div className={`${styles.note} ${note.image || note.live ? styles.noteImage : ''}`} role="alert" key={note.id}>
          {/* Livebild (MJPEG) bzw. Standbild; beim Ausblenden schließt der Browser den Stream */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {(note.live || note.image) && <img src={(note.live || note.image)!} alt="" className={styles.noteImg} />}
          {note.live && <span className={styles.liveBadge}>LIVE</span>}
          <div className={styles.noteBody}>
            {note.icon && <span className={styles.noteIcon}>{note.icon}</span>}
            <div>
              {note.title && <div className={styles.noteTitle}>{note.title}</div>}
              <div>{note.text}</div>
            </div>
          </div>
        </div>
      )}

      {message && !dark && <div className={styles.message}>{message}</div>}
    </div>
  );
}
