// Footy Up Admin service worker: shows phone notifications and opens the
// dashboard when one is tapped. It deliberately caches nothing, so the
// dashboard always loads the latest data and code.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Footy Up", {
      body: data.body || "",
      tag: data.tag,
      icon: "/admin/icon-192.png",
      data: { tab: data.tab || "overview" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const tab = (event.notification.data && event.notification.data.tab) || "overview";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => w.url.startsWith(self.registration.scope));
      if (open) {
        open.postMessage({ type: "open-tab", tab });
        return open.focus();
      }
      return self.clients.openWindow(`/admin/#${tab}`);
    })(),
  );
});
