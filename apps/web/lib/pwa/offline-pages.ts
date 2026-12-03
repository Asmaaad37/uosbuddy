/**
 * Launch fix 7: the service worker keeps the last copy of Explore, Timetable and Calendar so
 * they open offline. They're personal, so they're deleted when someone logs out or reaches the
 * login screen (a shared or borrowed phone must not show the last person's timetable).
 */
export async function clearOfflinePages() {
  try {
    if (typeof caches === "undefined") return;
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("pages-")).map((k) => caches.delete(k)));
  } catch {
    // Private mode or storage blocked: nothing was saved either.
  }
}
