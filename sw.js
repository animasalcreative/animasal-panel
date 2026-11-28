// 28.11: Animasal web paneli service worker. Yalnızca telefon bildirimi (web push) için; sayfaları önbelleğe almaz.
// Sunucu (Supabase Edge Function web-push) { baslik, metin, tur, url, etiket } gönderir.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { metin: e.data ? e.data.text() : '' } }
  const baslik = d.baslik || 'Animasal'
  e.waitUntil(self.registration.showNotification(baslik, {
    body: d.metin || '',
    icon: 'ikon-192.png',
    badge: 'ikon-192.png',
    tag: d.etiket || undefined,
    data: { url: d.url || './' }
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const hedef = new URL(e.notification.data?.url || './', self.registration.scope).href
  e.waitUntil((async () => {
    const pencereler = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of pencereler) if (c.url.startsWith(self.registration.scope)) { await c.focus(); return }
    await self.clients.openWindow(hedef)
  })())
})
