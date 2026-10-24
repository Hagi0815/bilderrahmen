'use client';
import { useEffect } from 'react';

// Service Worker: nötig für "Zum Startbildschirm hinzufügen" (Share Target)
// und für den Offline-Cache der Rahmen. Funktioniert nur über HTTPS.
export default function RegisterSW() {
  useEffect(() => {
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
  return null;
}
