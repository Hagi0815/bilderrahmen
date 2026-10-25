'use client';

import { useEffect, useRef, useState } from 'react';
import type { Frame, PlaylistItem } from '@/lib/types';
import styles from './frame.module.css';

const POLL_MS = 60_000; // neue Bilder/Einstellungen spätestens nach 1 Minute
const RELOAD_AFTER_MS = 12 * 60 * 60_000; // Chromium auf dem Pi regelmäßig frisch starten

type Slot = PlaylistItem & { key: number };

function isNight(f: Frame | null, now = new Date()) {
  if (!f?.nightStart || !f?.nightEnd) return false;
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const n = now.getHours() * 60 + now.getMinutes();
  const s = toMin(f.nightStart);
  const e = toMin(f.nightEnd);
  return s < e ? n >= s && n < e : n >= s || n < e; // auch über Mitternacht
}

function ordered(items: PlaylistItem[], mode: Frame['orderMode'], avoidFirst?: string) {
  const list = [...items];
  if (mode === 'newest') return list.sort((a, b) => b.takenAt - a.takenAt);
  if (mode === 'oldest') return list.sort((a, b) => a.takenAt - b.takenAt);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  if (list.length > 1 && list[0].id === avoidFirst) list.push(list.shift()!);
  return list;
}

function fmtMonth(ms: number) {
  return new Date(ms).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
}

export default function FrameView({ id }: { id: number }) {
  const [layers, setLayers] = useState<[Slot | null, Slot | null]>([null, null]);
  const [front, setFront] = useState(0);
  const [night, setNight] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);

  const frameRef = useRef<Frame | null>(null);
  const itemsRef = useRef<PlaylistItem[]>([]);
  const queueRef = useRef<PlaylistItem[]>([]);
  const currentRef = useRef<string | undefined>();
  const frontRef = useRef(0);
  const keyRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const stepRef = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    const startedAt = Date.now();

    const schedule = (ms: number) => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => stepRef.current(), ms);
    };

    async function fetchPlaylist() {
      try {
        const res = await fetch(`/api/frames/${id}/playlist`, { cache: 'no-store' });
        if (res.status === 404) {
          setMessage(`Bildschirm ${id} existiert nicht – bitte in den Einstellungen anlegen.`);
          return;
        }
        const data: { frame: Frame; images: PlaylistItem[] } = await res.json();
        const prevIds = new Set(itemsRef.current.map((i) => i.id));
        const ids = new Set(data.images.map((i) => i.id));
        const firstLoad = frameRef.current === null;
        const modeChanged = frameRef.current?.orderMode !== data.frame.orderMode;

        frameRef.current = data.frame;
        setFrame(data.frame);
        itemsRef.current = data.images;

        if (modeChanged) {
          queueRef.current = [];
        } else {
          // Gelöschte/deaktivierte raus, neu hinzugefügte Bilder als Nächstes zeigen
          const fresh = data.images.filter((i) => !prevIds.has(i.id));
          queueRef.current = [...fresh, ...queueRef.current.filter((i) => ids.has(i.id) && !fresh.includes(i))];
        }

        if (firstLoad) stepRef.current();
        else if (currentRef.current && !ids.has(currentRef.current)) stepRef.current();
        else if (!currentRef.current && data.images.length) stepRef.current();
      } catch {
        // Server kurz weg: einfach mit dem Bekannten weitermachen
      }
    }

    function nextItem() {
      const items = itemsRef.current;
      if (!items.length) return null;
      if (!queueRef.current.length) {
        queueRef.current = ordered(items, frameRef.current?.orderMode ?? 'shuffle', currentRef.current);
      }
      return queueRef.current.shift()!;
    }

    stepRef.current = async () => {
      if (stopped) return;
      const f = frameRef.current;
      const interval = (f?.intervalSec ?? 30) * 1000;

      if (isNight(f)) {
        setNight(true);
        currentRef.current = undefined;
        return schedule(30_000);
      }
      setNight(false);

      if (Date.now() - startedAt > RELOAD_AFTER_MS) {
        window.location.reload();
        return;
      }

      const item = nextItem();
      if (!item) {
        setLayers([null, null]);
        currentRef.current = undefined;
        setMessage((m) => m ?? 'Noch keine Bilder – einfach übers Handy hinzufügen.');
        return schedule(15_000);
      }
      setMessage(null);

      if (item.id === currentRef.current && itemsRef.current.length === 1) return schedule(interval);

      try {
        // Erst vollständig laden und dekodieren, dann überblenden -> kein Ruckeln
        const pre = new Image();
        pre.src = item.url;
        await pre.decode();
      } catch {
        return schedule(2_000); // Bild kaputt/nicht erreichbar -> nächstes
      }
      if (stopped) return;

      const back = 1 - frontRef.current;
      const slot: Slot = { ...item, key: ++keyRef.current };
      setLayers((prev) => {
        const next = [...prev] as [Slot | null, Slot | null];
        next[back] = slot;
        return next;
      });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          frontRef.current = back;
          setFront(back);
        })
      );
      currentRef.current = item.id;
      schedule(interval);
    };

    fetchPlaylist();
    const poll = setInterval(fetchPlaylist, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(poll);
      clearTimeout(timerRef.current);
    };
  }, [id]);

  const fit = frame?.fit ?? 'contain';

  return (
    <div className={styles.stage} data-frame>
      {layers.map((slot, i) =>
        slot ? (
          <figure
            key={i}
            className={styles.layer}
            style={{ opacity: !night && front === i ? 1 : 0 }}
            aria-hidden={front !== i}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slot.url} alt="" className={styles.img} style={{ objectFit: fit }} />
            {frame?.showCaption && (
              <figcaption className={styles.caption}>
                {slot.caption && <span className={styles.captionText}>{slot.caption}</span>}
                <span className={styles.date}>{fmtMonth(slot.takenAt)}</span>
              </figcaption>
            )}
          </figure>
        ) : null
      )}
      {message && !night && <div className={styles.message}>{message}</div>}
    </div>
  );
}
