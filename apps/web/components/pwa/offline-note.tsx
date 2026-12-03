"use client";

import { useEffect, useState } from "react";
import { CloudOff } from "lucide-react";

const STALE_MS = 5 * 60 * 1000;

function syncedLabel(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/**
 * Launch fix 7: "Offline · last synced Wed 10:05" on a page opened from the phone's saved copy.
 * `renderedAt` is when the server made the page; a copy older than 5 minutes when it opens, or
 * no connection, means the student is looking at saved data.
 */
export function OfflineNote({ renderedAt }: { renderedAt: string }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const stale = Date.now() - new Date(renderedAt).getTime() > STALE_MS;
    const update = () => setShow(stale || !navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [renderedAt]);

  if (!show) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-card bg-tint px-4 py-2.5 text-footnote font-semibold text-tint-text"
    >
      <CloudOff className="size-4 shrink-0" aria-hidden />
      Offline · last synced {syncedLabel(renderedAt)}
    </p>
  );
}

/** Deletes saved offline pages when the login screen opens (launch fix 7). */
export function ClearOfflinePages() {
  useEffect(() => {
    void import("@/lib/pwa/offline-pages").then((m) => m.clearOfflinePages());
  }, []);
  return null;
}
