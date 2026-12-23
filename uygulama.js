// Animasal Pipeline — WEB PANELİ (14.11.2026). Gerçek Supabase'te DENENMEDİ.
// Giriş: Google (Supabase Auth, pkce) → google_bagla (kişiye bağlar) → web_ben (kim, rol, genel nöbet).
// Ekip: SADE ekran (kendi planları, acil, "Bugün geliyorum / gelemiyorum", genel nöbet açıksa "İşi al").
// Yönetim: Pano, İşler, Post prod, Mesajlar, Nöbet, Teslim tarihleri, Benim işlerim.
// OKUMA tablolardan (sunucudaki kurallar / RLS kimin neyi göreceğini belirler); YAZMA yalnızca web_* işlevleriyle
// (app/supabase/web-panel.sql; sunucu çağıranın rolünü denetler, JSON alanlarını masaüstüyle aynı biçimde yazar).
// config.js: window.AP_AYAR = { url, anahtar } (yap.mjs app/.env.local'dan yazar; yalnızca publishable anahtar).
/* global supabase */
'use strict'
const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const sakla = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
const al = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const GUN = 24 * 3600e3

const sb = supabase.createClient(window.AP_AYAR.url, window.AP_AYAR.anahtar, {
  auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, storageKey: 'wp-oturum' }
})

// ---- sözlük ----
const DURUM_YAZI = { bekliyor: 'Bekliyor', calisiliyor: 'Çalışılıyor', bitti: 'Bitti', kontrolde: 'Kontrolde', revize: 'Revize', onay: 'Onaylandı', teslim: 'Teslim edildi', iptal: 'İptal' }
const DURUM_SECIM = ['bekliyor', 'calisiliyor', 'bitti', 'kontrolde', 'revize', 'onay', 'teslim']
const BITMIS = ['bitti', 'kontrolde', 'onay', 'teslim', 'iptal']
const ROL_YAZI = { yonetici1: 'Yönetici 1', yonetici2: 'Yönetici 2', ekip: 'Ekip' }
const NOBET_YETKILERI = [
  ['mesaj', 'Ekibe ekranın ortasında mesaj'],
  ['acil', 'Planı / projeyi acile çekme'],
  ['izin', 'Sıra dışı başlatma isteklerini yanıtlama'],
  ['atama', 'Planı başka kişiye verme'],
  ['durum', 'Plan durumunu değiştirme'],
  ['wetransfer', 'Gelen WeTransfer linkini dağıtma'],
  ['teslim', 'Bölümü / projeyi "Teslim edildi" işaretleme']
]
const NOBET_VARSAYILAN = ['mesaj', 'acil', 'izin', 'atama', 'wetransfer']
const PP_TUR = { acil: 'Acil isteği', 'teslim-tarihi': 'Teslim tarihi isteği', karar: 'Karar', 'kalanlari-onayla': 'Kalanları onayla', link: 'Link' }
const PP_KARAR = { ok: 'onayladı', rev: 'revizeye aldı', eks: 'eksik bildirdi' }

// sunucu hata kodları → basit Türkçe
const HATALAR = [
  ['Could not find the function', 'Sunucuda web paneli kurulmamış (web-panel.sql çalıştırılmalı).'],
  ['schema cache', 'Sunucuda web paneli kurulmamış (web-panel.sql çalıştırılmalı).'],
  ['yalnizca yonetim', 'Bunu yalnızca yönetim yapabilir.'],
  ['uye degil', 'Hesabın ekipte bağlı değil.'],
  ['genel nobet acik degil', 'Genel nöbet şu an kapalı.'],
  ['genel nobete giremezsin', 'Genel nöbete girme iznin yok.'],
  ['bu plan alinamaz', 'Bu plan alınamaz: başlanmış ya da başkasına verilmiş.'],
  ['plan yok', 'Plan bulunamadı (silinmiş olabilir).'],
  ['proje yok', 'Proje bulunamadı.'],
  ['kisi yok', 'Kişi bulunamadı ya da pasif.'],
  ['iptal edilmis plan', 'İptal edilmiş plan webde değiştirilmez.'],
  ['planda revize yok', 'Bu planda revize yok.'],
  ['mesaj bos', 'Mesaj boş.'],
  ['karsi oneri metni bos', 'Karşı öneriyi yaz.'],
  ['tarih bicimi', 'Tarih biçimi yanlış.'],
  ['gecersiz', 'Geçersiz seçim.'],
  ['Failed to fetch', 'İnternet bağlantısı yok gibi.']
]
const hataYazi = (m) => (HATALAR.find(([k]) => String(m || '').includes(k)) || [null, 'Olmadı: ' + m])[1]

// ---- durum ----
const D = {
  ben: null, sekme: al('wp-sekme') || 'pano', taslak: {}, mesgul: false, sonOrtak: 0, acik: new Set(),
  kisiler: [], kisiMap: new Map(), projeler: [], ayar: { nobetler: [], genelNobet: null },
  gorevler: null, gnPlanlar: [],
  saatler: null, panoPlan: new Map(), acilPlanlar: [],
  isP: al('wp-is-proje'), isB: al('wp-is-bolum'), isSuz: 'acik', planlar: null,
  ppIstek: null, ppMesaj: [], ppNo: new Map(), ppPlanBilgi: new Map(), ppSohbet: null, ppSohbetListe: [], ppHedef: null, ppSayi: 0,
  // 17.12: Post prod sekmesinde kim çevrimiçi + post prod sayfasının plan listesinin karşılığı
  kilitBitis: 0, satirAcik: new Set(), // 17.12: İşler'de iki adımlı güvenlik (kilit + satır onayı)
  ppCc: [], ppB: al('wp-pp-bolum'), ppSuz: al('wp-pp-suz') || 'hepsi', ppPlanlar: null,
  kanal: al('wp-kanal') || 'genel', kanalMesaj: null,
  nbYetki: new Set(NOBET_VARSAYILAN)
}

// ---- küçük yardımcılar ----
function bildir(metin, hata = false) {
  const t = document.createElement('div')
  t.className = 'tost' + (hata ? ' hata' : '')
  t.textContent = metin
  $('#bildirim').appendChild(t)
  setTimeout(() => t.remove(), hata ? 4500 : 2200)
}
const kaydedildi = (metin) => bildir('✓ ' + metin)

// ---- telefon bildirimi (web push, 28.11) ----
// iPhone'da yalnızca ana ekrana eklenmiş uygulamada (iOS 16.4+) çalışır; izin bir kez, düğmeye basınca istenir.
// Abonelik Supabase'e yazılır (push_abone); bildirimleri sunucu gönderir (Pipeline kapalı olsa da). SQL: app/supabase/web-push.sql
const iosMu = /iPhone|iPad|iPod/.test(navigator.userAgent)
const anaEkrandaMi = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true
const pushDestekli = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!window.AP_AYAR?.vapid
D.push = { durum: 'bilinmiyor' } // yok | anaekran | kapali | reddedildi | acik | hata
function b64Uint8(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}
async function pushHazirla() {
  if (!pushDestekli()) { D.push = { durum: iosMu && !anaEkrandaMi() ? 'anaekran' : 'yok' }; return }
  try {
    const reg = await navigator.serviceWorker.register('sw.js')
    const sub = await reg.pushManager.getSubscription()
    if (Notification.permission === 'denied') D.push = { durum: 'reddedildi' }
    else if (sub) {
      D.push = { durum: 'acik' }
      // aynı abonelik sunucuda da olsun (kişi değiştiyse ya da tablo sonradan kurulduysa)
      const j = sub.toJSON()
      sb.rpc('push_abone', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_cihaz: navigator.userAgent }).then(() => {}, () => {})
    } else D.push = { durum: 'kapali' }
  } catch (e) { D.push = { durum: 'hata', hata: e.message } }
}
async function pushAc() {
  if (!pushDestekli()) return bildir(iosMu && !anaEkrandaMi() ? "Önce Safari'de Paylaş → Ana Ekrana Ekle, sonra ana ekrandaki Animasal'dan aç." : 'Bu tarayıcı telefon bildirimini desteklemiyor.', true)
  const izin = await Notification.requestPermission()
  if (izin !== 'granted') { D.push = { durum: izin === 'denied' ? 'reddedildi' : 'kapali' }; ciz(true); return bildir('Bildirim izni verilmedi.', true) }
  const reg = await navigator.serviceWorker.register('sw.js')
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64Uint8(window.AP_AYAR.vapid) }))
  const j = sub.toJSON()
  const r = await sb.rpc('push_abone', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_cihaz: navigator.userAgent })
  if (r.error) { D.push = { durum: 'hata', hata: r.error.message }; ciz(true); return bildir(/Could not find/.test(r.error.message) ? 'Sunucuda bildirim kurulumu eksik (web-push.sql çalıştırılmalı).' : 'Kaydedilemedi: ' + r.error.message, true) }
  D.push = { durum: 'acik' }
  ciz(true)
  kaydedildi('Telefon bildirimleri açık')
  sb.rpc('push_dene').then(() => {}, () => {})
}
async function pushKapat() {
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = reg && (await reg.pushManager.getSubscription())
    if (sub) { await sb.rpc('push_iptal', { p_endpoint: sub.endpoint }); await sub.unsubscribe() }
  } catch {}
  D.push = { durum: 'kapali' }
  ciz(true)
  kaydedildi('Bu telefonda bildirimler kapandı')
}
function pushKarti() {
  const p = D.push.durum
  if (p === 'bilinmiyor' || p === 'yok') return ''
  if (p === 'acik') return `<section class="kart push-kart acik"><div class="push-satir"><span>🔔 <b>Telefon bildirimleri açık</b><br><span class="kucuk soluk">Planlar geldiğinde, revizede, acil işte ve yönetim mesajında bu telefona haber gelir.</span></span>
    <span class="push-dugmeler"><button class="kucuk-btn" data-is="pushDene">Deneme gönder</button><button class="kucuk-btn" data-is="pushKapat">Kapat</button></span></div></section>`
  const metin = p === 'anaekran' ? "Bildirim almak için Safari'de <b>Paylaş → Ana Ekrana Ekle</b> de, sonra ana ekrandaki <b>Animasal</b>'dan aç ve buradan bildirimleri aç."
    : p === 'reddedildi' ? 'Bildirim izni kapalı. iPhone: <b>Ayarlar → Bildirimler → Animasal</b>, izin ver, sonra buraya dön.'
    : p === 'hata' ? 'Bildirimler açılamadı: ' + esc(D.push.hata || '')
    : 'Planlar geldiğinde, revizede ve acil işte telefonuna haber gelsin.'
  return `<section class="kart push-kart"><div class="push-satir"><span>🔔 <b>Telefon bildirimleri kapalı</b><br><span class="kucuk soluk">${metin}</span></span>
    ${p === 'kapali' || p === 'hata' ? '<span class="push-dugmeler"><button class="btn ana" data-is="pushAc">Bildirimleri aç</button></span>' : ''}</div></section>`
}
const kisiAd = (id) => (id ? D.kisiMap.get(id)?.ad || 'Bilinmeyen kişi' : '—')
const bolumKisa = (no) => (no == null ? '' : 'BLM_' + String(no).padStart(2, '0'))
const projeBolum = (p, no) => `${p?.ad || ''}${no == null ? '' : ' ' + bolumKisa(no)}`
const projeBul = (pid) => D.projeler.find((p) => p.id === pid)
const kisaNo = (no) => String(no ?? '').split(' ')[0]
const p2 = (n) => String(n).padStart(2, '0')
const yerelIso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`
const istanbulGunu = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date())
const noSirasi = (a, b) => String(a.veri?.no ?? a.no ?? '').localeCompare(String(b.veri?.no ?? b.no ?? ''), 'tr', { numeric: true })
function tarihAl(t) {
  if (!t) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  if (m) return { d: new Date(+m[1], +m[2] - 1, +m[3], 23, 59), gunluk: true }
  const d = new Date(t)
  return isNaN(d) ? null : { d, gunluk: false }
}
function tarihYaz(t) {
  const x = tarihAl(t)
  if (!x) return t ? esc(t) : '—'
  const o = { weekday: 'short', day: '2-digit', month: '2-digit' }
  if (!x.gunluk) Object.assign(o, { hour: '2-digit', minute: '2-digit' })
  return x.d.toLocaleString('tr-TR', o)
}
function sureYaz(ms) {
  const dk = Math.max(0, Math.floor(ms / 60000))
  if (dk < 60) return dk + ' dk'
  const sa = Math.floor(dk / 60)
  return sa + ' sa ' + (dk % 60) + ' dk'
}
function kalanYaz(t) {
  const x = tarihAl(t)
  if (!x) return ''
  const ms = x.d - Date.now()
  if (ms < 0) return '<span style="color:var(--rev);font-weight:700">geçti</span>'
  const gun = Math.floor(ms / GUN)
  if (gun === 0) return '<span style="color:var(--acil);font-weight:700">bugün</span>'
  return gun === 1 ? '<span style="color:var(--eks);font-weight:700">yarın</span>' : gun + ' gün kaldı'
}
// Plan satırı: kapalıyken tek satır (ACİL, no, durum, kısa açıklama, sağda ek bilgi); dokununca ayrıntı açılır.
// Açık satırlar D.acik'te tutulur, 30 sn'lik yenilemede kapanmaz.
// Kişinin rengi (Tercihler → Ekip renkleri); yalnızca #rrggbb kabul edilir.
const kisiRenk = (id) => { const r = D.kisiMap?.get(id)?.renk; return /^#[0-9a-f]{6}$/i.test(r || '') ? r : '' }
const renkliAd = (id, ad = kisiAd(id)) => { const r = kisiRenk(id); return r ? `<span class="kisi-et" style="--kr:${r}">${esc(ad)}</span>` : esc(ad) }
function planSatiri({ anahtar, acil, iptal, no, durum, aciklama, sag = '', govde, renk = '' }) {
  return `<details class="plan satirli ${acil && !iptal ? 'acil' : ''} ${iptal ? 'iptal' : ''} " data-ac="${esc(anahtar)}" ${D.acik.has(anahtar) ? 'open' : ''}>
    <summary class="plan-satir">${acil && !iptal ? '<span class="acil-yazi">ACİL</span>' : ''}<span class="no">${esc(kisaNo(no))}</span>${durumRozet(durum)}<span class="kisa">${esc(aciklama || '')}</span>${sag ? `<span class="sag-bilgi">${sag}</span>` : ''}</summary>
    <div class="plan-govde">${govde}</div>
  </details>`
}
const durumRozet = (d) =>`<span class="durum d-${esc(d || 'bekliyor')}">${esc(DURUM_YAZI[d] || d || 'Bekliyor')}</span>`

async function rpc(ad, args = {}) {
  const r = await sb.rpc(ad, args)
  if (r.error) throw new Error(hataYazi(r.error.message))
  if (r.data && typeof r.data === 'object' && r.data.ok === false) throw new Error(r.data.hata || 'Olmadı.')
  return r.data
}
async function sec(sorgu) {
  const r = await sorgu
  if (r.error) throw new Error(hataYazi(r.error.message))
  return r.data || []
}

// ---- tema ----
function temaUygula() {
  const t = al('wp-tema') || ''
  if (t) document.documentElement.dataset.theme = t
  else delete document.documentElement.dataset.theme
}
const TEMA_YAZI = { '': 'Tema: otomatik', light: 'Tema: açık', dark: 'Tema: koyu' }

// ---- giriş ----
// 22.12 (Aytaç): giriş ve yükleniyor ekranında maskot (ahtapot) animasyonu; "hareketi azalt" açıksa yok
const maskotAcik = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const maskotVideo = (ad) => (maskotAcik() ? `<video class="maskot" src="maskot/${ad}.mp4" autoplay muted loop playsinline aria-hidden="true"></video>` : '')
async function basla() {
  temaUygula()
  if ($('#kok .yukleniyor')) $('#kok').innerHTML = `<div class="yukleniyor">${maskotVideo('yukleniyor')}<div>Yükleniyor…</div></div>`
  const { data } = await sb.auth.getSession()
  if (!data.session) return girisEkrani()
  if (/[?&]code=/.test(location.search)) history.replaceState(null, '', location.pathname)
  const eposta = data.session.user?.email || ''
  const g = await sb.rpc('google_bagla')
  if (g.error) {
    const m = g.error.message || ''
    const yazi = /ortak hesap/.test(m) ? 'Ofisin ortak Google hesabıyla girilmez. Kendi Gmail adresinle gir.'
      : /pasif/.test(m) ? 'Hesabın pasif. Yönetimle konuş.'
      : /google hesabi degil/.test(m) ? 'Yalnızca Google ile girilir.'
      : 'Giriş doğrulanamadı: ' + hataYazi(m)
    await sb.auth.signOut()
    return girisEkrani(yazi)
  }
  if (!g.data) {
    await sb.auth.signOut()
    return girisEkrani(`${eposta} ekipte kayıtlı değil. Yönetim, Pipeline'da Ekip → kişi → Giriş yöntemleri'nden bu adresi bağlamalı.`)
  }
  try {
    D.ben = await rpc('web_ben')
  } catch (e) {
    return girisEkrani(e.message, true)
  }
  if (!D.ben) return girisEkrani('Hesabın ekipte bağlı değil ya da pasif.', true)
  const gecerli = ['pano', 'isler', 'pp', 'mesaj', 'nobet', 'teslim', 'benim']
  if (!D.ben.yonetim || !gecerli.includes(D.sekme)) D.sekme = D.ben.yonetim ? 'pano' : 'benim'
  await pushHazirla()
  await tazele(true)
  setInterval(() => { if (document.visibilityState === 'visible' && !D.mesgul) tazele() }, 30e3)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tazele() })
}
function girisEkrani(hata = '', cikis = false) {
  $('#kok').innerHTML = `<div class="dis"><div class="kart giris">${maskotVideo('giris')}<img src="ikon-192.png" alt=""><h1>Animasal Pipeline</h1>
    <p class="soluk">Ekipteki Google adresinle gir. Ekip kendi planlarını, yönetim panoyu görür.</p>
    ${hata ? `<div class="hata-kutu">${esc(hata)}</div>` : ''}
    <button class="btn ana genis" data-is="googleGiris">Google ile giriş</button>
    ${cikis ? '<button class="btn genis" data-is="cikis">Başka hesapla gir</button>' : ''}</div></div>`
}

// ---- veri yükleme ----
async function ortakYukle() {
  const [k, p, a] = await Promise.all([
    sec(sb.from('kullanicilar').select('id,veri')),
    sec(sb.from('projeler').select('id,veri')),
    sec(sb.from('ayarlar').select('anahtar,veri').in('anahtar', ['nobetler', 'genelNobet', '_sira']))
  ])
  const ayar = Object.fromEntries(a.map((r) => [r.anahtar, r.veri]))
  const sira = ayar._sira || {}
  const sirala = (liste, ids) => liste.sort((x, y) => ((ids || []).indexOf(x.id) + 1 || 1e9) - ((ids || []).indexOf(y.id) + 1 || 1e9))
  D.kisiler = sirala(k.map((r) => ({ ...r.veri, id: r.id })), sira.kullanicilar)
  D.kisiMap = new Map(D.kisiler.map((x) => [x.id, x]))
  D.projeler = sirala(p.map((r) => ({ ...r.veri, id: r.id })), sira.projeler).filter((x) => !x.arsiv)
  D.tumProjeNo = p.map((r) => +r.veri?.no || 0) // yeni proje no önerisi (arşivdekiler dahil)
  D.ayar = { nobetler: Array.isArray(ayar.nobetler) ? ayar.nobetler : [], genelNobet: ayar.genelNobet && typeof ayar.genelNobet === 'object' ? ayar.genelNobet : null }
  // post prod rozeti: kararınızı bekleyen istek + okunmamış mesaj
  const [i, m] = await Promise.all([
    sb.from('musteri_istekleri').select('id', { count: 'exact', head: true }).eq('durum', 'ortak'),
    sb.from('musteri_mesajlari').select('id', { count: 'exact', head: true }).eq('taraf', 'musteri').is('okundu_animasal', null)
  ])
  D.ppSayi = (i.count || 0) + (m.count || 0)
  // üst şerit: şu an post prod sayfasında olanlar (son 90 sn; tablo yoksa sessizce boş)
  try {
    const cc = await sb.from('musteri_cevrimici').select('proje_id,kim,eposta').gte('son', new Date(Date.now() - 90e3).toISOString())
    D.ppSimdi = (cc.data || []).filter((x) => projeBul(x.proje_id))
  } catch { D.ppSimdi = [] }
  // üst bildirim şeridi: bitmemiş acil planlar (açık projelerde)
  const acil = await sb.from('planlar').select('id,proje_id,durum:veri->>durum').eq('veri->>acil', 'true')
  D.acilSayi = (acil.data || []).filter((r) => !BITMIS.includes(r.durum) && projeBul(r.proje_id)).length
  // Görevlerim sekmesindeki sayı (yöneticinin kendi bitmemiş işleri)
  try { D.gorevler = await rpc('web_gorevlerim'); D.gorevSayi = (D.gorevler || []).length } catch { /* sekme açılınca yeniden denenir */ }
  D.sonOrtak = Date.now()
}

async function benimYukle() {
  D.ben = (await rpc('web_ben')) || D.ben
  D.gorevler = await rpc('web_gorevlerim')
  D.gorevSayi = (D.gorevler || []).length
  D.gnPlanlar = D.ben.genelNobet?.gecerli && D.ben.genelNobetIzni ? await rpc('web_genel_nobet_planlar') : []
}

async function panoYukle() {
  const once = new Date(Date.now() - 1.5 * GUN).toISOString()
  const [s, acil] = await Promise.all([
    sec(sb.from('saatler').select('id,kisi,veri').is('veri->>bit', null).gte('guncelleme', once)),
    sec(sb.from('planlar').select('id,proje_id,bolum_no,veri').eq('veri->>acil', 'true'))
  ])
  D.saatler = s.map((r) => ({ ...r.veri, id: r.id, kisi: r.kisi }))
  const ids = [...new Set(D.saatler.map((x) => x.planId).filter(Boolean))]
  const pl = ids.length ? await sec(sb.from('planlar').select('id,proje_id,bolum_no,veri').in('id', ids)) : []
  D.panoPlan = new Map(pl.map((r) => [r.id, r]))
  D.acilPlanlar = acil.filter((r) => !BITMIS.includes(r.veri.durum) && projeBul(r.proje_id)).sort(noSirasi)
}

// 17.12: bölümlerin plan sayıları (seçimde gösterilir; ilk açılışta planı olan son bölüm seçilir)
async function bolumSayilari(pid) {
  const l = await sec(sb.from('planlar').select('bolum_no').eq('proje_id', pid))
  const m = new Map()
  for (const r of l) m.set(String(r.bolum_no ?? ''), (m.get(String(r.bolum_no ?? '')) || 0) + 1)
  D.bolumSayi = { pid, m }
  return m
}
async function bolumSec(p, mevcut) {
  const bolumler = Array.isArray(p.bolumler) ? p.bolumler : null
  if (!bolumler) return ''
  const m = await bolumSayilari(p.id)
  if (bolumler.some((b) => String(b.no) === String(mevcut))) return String(mevcut)
  const dolu = (b) => (m.get(String(b.no)) || 0) > 0
  const acik = bolumler.filter((b) => b.durum !== 'teslim')
  const sec_ = [...acik].reverse().find(dolu) || [...bolumler].reverse().find(dolu) || acik[acik.length - 1] || bolumler[bolumler.length - 1] || {}
  return String(sec_.no ?? '')
}
// Bölümler yan yana düğmeler (teslim edilenler soluk, ✓); yer: 'is' (İşler) | 'pp' (Post prod)
const bolumDugmeleri = (bolumler, secili, yer, ek = '') => `<div class="bolum-dugmeler" role="tablist" aria-label="Bölüm">${bolumler.map((b) => {
  const n = D.bolumSayi?.m?.get(String(b.no)) || 0
  return `<button class="sekme bolum-dugme ${b.durum === 'teslim' ? 'teslim' : ''}" role="tab" aria-selected="${String(b.no) === String(secili)}" data-is="bolumSec" data-yer="${yer}" data-k="${b.no}" title="${esc(bolumKisa(b.no) + (b.ad ? ' · ' + b.ad : '') + (b.durum === 'teslim' ? ' · teslim edildi' : ''))}">${b.durum === 'teslim' ? '✓ ' : ''}${bolumKisa(b.no)}${b.ad ? ' · ' + esc(b.ad) : ''} <span class="soluk">${n || '—'}</span></button>` }).join('')}${ek}</div>`

async function islerYukle() {
  if (!D.projeler.some((p) => p.id === D.isP)) D.isP = D.projeler[0]?.id || null
  const p = projeBul(D.isP)
  if (!p) { D.planlar = []; return }
  D.isB = await bolumSec(p, D.isB)
  let q = sb.from('planlar').select('id,proje_id,bolum_no,veri').eq('proje_id', p.id)
  q = D.isB === '' ? q.is('bolum_no', null) : q.eq('bolum_no', Number(D.isB))
  D.planlar = (await sec(q)).sort(noSirasi)
}

async function ppYukle() {
  const once = new Date(Date.now() - GUN).toISOString()
  const [ist, msj] = await Promise.all([
    sec(sb.from('musteri_istekleri').select('*').or(`durum.in.(ortak,karsi),zaman.gt.${once}`).order('zaman', { ascending: false }).limit(200)),
    sec(sb.from('musteri_mesajlari').select('*').or(`okundu_animasal.is.null,zaman.gt.${once}`).order('zaman', { ascending: false }).limit(300))
  ])
  D.ppIstek = ist
  D.ppMesaj = msj
  const ids = [...new Set([...ist, ...msj].map((x) => x.plan_id).filter((x) => x && !D.ppPlanBilgi.has(x)))]
  if (ids.length) for (const r of await sec(sb.from('planlar').select('id,no:veri->>no,aciklama:veri->>aciklama,durum:veri->>durum').in('id', ids))) { D.ppNo.set(r.id, r.no); D.ppPlanBilgi.set(r.id, { aciklama: r.aciklama || '', durum: r.durum || '' }) }
  if (D.ppSohbet) {
    const l = await sec(sb.from('musteri_mesajlari').select('*').eq('proje_id', D.ppSohbet).order('zaman', { ascending: false }).limit(300))
    D.ppSohbetListe = l.reverse()
    return
  }
  // Post prod sayfasında kim var (postprod-cevrimici.sql; tablo yoksa sessizce boş)
  try {
    const r = await sb.from('musteri_cevrimici').select('*').gte('son', new Date(Date.now() - 14 * GUN).toISOString()).order('son', { ascending: false }).limit(200)
    D.ppCc = r.error ? [] : r.data || []
  } catch { D.ppCc = [] }
  await ppPlanYukle()
}

// Post prod sayfasının plan listesinin karşılığı: seçili proje / bölümün planları
async function ppPlanYukle() {
  if (!D.projeler.some((p) => p.id === D.isP)) D.isP = D.projeler[0]?.id || null
  const p = projeBul(D.isP)
  if (!p) { D.ppPlanlar = []; return }
  D.ppB = await bolumSec(p, D.ppB)
  let q = sb.from('planlar').select('id,proje_id,bolum_no,veri').eq('proje_id', p.id)
  q = D.ppB === '' ? q.is('bolum_no', null) : q.eq('bolum_no', Number(D.ppB))
  D.ppPlanlar = (await sec(q)).sort(noSirasi)
}

async function mesajYukle() {
  const l = await sec(sb.from('mesajlar').select('id,kanal,veri').eq('kanal', D.kanal).order('veri->>zaman', { ascending: false }).limit(80))
  D.kanalMesaj = l.map((r) => r.veri).filter(Boolean).reverse()
}

async function tazele(zorla = false) {
  if (!D.ben) return
  try {
    if (D.ben.yonetim && (zorla || Date.now() - D.sonOrtak > 60e3)) await ortakYukle()
    const s = D.sekme
    if (s === 'benim') await benimYukle()
    else if (s === 'pano') await panoYukle()
    else if (s === 'isler') await islerYukle()
    else if (s === 'pp') await ppYukle()
    else if (s === 'mesaj') await mesajYukle()
  } catch (e) {
    bildir(e.message, true)
  }
  ciz(zorla)
}

// ---- çizim ----
// Yazı kutusundayken (odak) kendiliğinden yenileme ekranı yeniden kurmaz; yazılanlar D.taslak'ta saklanır.
const odakta = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('#kok').contains(a) }
function ciz(zorla = false) {
  if (!D.ben) return
  if (!zorla && odakta()) return
  const sekmeler = D.ben.yonetim
    ? [['pano', 'Pano'], ['benim', 'Görevlerim', D.gorevSayi], ['pp', 'Post prod', D.ppSayi], ['mesaj', 'Mesajlar'], ['nobet', 'Nöbet'], ['teslim', 'Teslim']]
    : []
  // Yönetimde en üstte her sekmede duran bildirim şeridi (dokununca ilgili sekme açılır)
  let serit = ''
  if (D.ben.yonetim) {
    const nl = yerelIso(new Date())
    const nobetSimdi = (D.ayar?.nobetler || []).filter((n) => !n.bitirildi && n.bas <= nl && nl < n.bit)
    const gn = D.ayar?.genelNobet
    const gnAcik = gn && gn.acik && (!gn.bitis || Date.parse(gn.bitis) > Date.now())
    const ogeler = []
    if (D.ppSimdi?.length) ogeler.push(`<button class="bildirim-oge" data-is="sekme" data-k="pp">● ${esc([...new Set(D.ppSimdi.map((x) => x.kim || x.eposta))].join(', '))} post prod sayfasında</button>`)
    if (D.ppSayi) ogeler.push(`<button class="bildirim-oge uyari" data-is="sekme" data-k="pp">Post prod: ${D.ppSayi} bekliyor</button>`)
    if (D.acilSayi) ogeler.push(`<button class="bildirim-oge uyari" data-is="sekme" data-k="pano">${D.acilSayi} acil plan</button>`)
    if (nobetSimdi.length) ogeler.push(`<button class="bildirim-oge" data-is="sekme" data-k="nobet">☾ Nöbette: ${esc(nobetSimdi.map((n) => kisiAd(n.kisi)).join(', '))}</button>`)
    if (gnAcik) ogeler.push(`<button class="bildirim-oge" data-is="sekme" data-k="nobet">Genel nöbet açık</button>`)
    serit = `<div class="dis bildirim-serit">${ogeler.length ? ogeler.join('') : '<span class="bildirim-oge tamam">✓ Bekleyen bir şey yok</span>'}</div>`
  }
  const icerik = { benim: benimEkrani, pano: panoEkrani, isler: islerEkrani, pp: ppEkrani, mesaj: mesajEkrani, nobet: nobetEkrani, teslim: teslimEkrani }[D.sekme] || benimEkrani
  const kaydir = window.scrollY
  $('#kok').innerHTML = `
    <header class="ust"><div class="dis">
      <img class="logo" src="ikon-192.png" alt="">
      <div class="marka">Animasal<small>${esc(D.ben.ad || '')} · ${esc(ROL_YAZI[D.ben.rol] || D.ben.rol || '')}</small></div>
      ${D.ben.yonetim && D.projeler.length ? `<select class="ust-proje ${D.sekme === 'isler' ? 'secili' : ''}" data-degis="ustProje" aria-label="Proje" title="İşler ve Post prod sekmeleri bu projeyi gösterir">${D.projeler.map((x) => { const n = D.ppIstek ? D.ppIstek.filter((i) => i.proje_id === x.id && i.durum === 'ortak').length + D.ppMesaj.filter((m) => m.proje_id === x.id && m.taraf === 'musteri' && !m.okundu_animasal).length : 0; return `<option value="${esc(x.id)}" ${x.id === D.isP && !(D.sekme === 'isler' && D.form === 'proje') ? 'selected' : ''}>${esc(x.ad)}${x.acil ? ' · ACİL' : ''}${n ? ` · ${n} bekliyor` : ''}</option>` }).join('')}<option value="__yeni" ${D.sekme === 'isler' && D.form === 'proje' ? 'selected' : ''}>+ Yeni proje…</option></select>` : ''}
      <div class="sag">
        <button class="kucuk-btn" data-is="tema" title="${esc(TEMA_YAZI[al('wp-tema') || ''])}" aria-label="${esc(TEMA_YAZI[al('wp-tema') || ''])}">◐</button>
        <button class="kucuk-btn" data-is="cikis">Çıkış</button>
      </div></div>
      ${sekmeler.length ? `<div class="dis"><nav class="sekmeler" role="tablist">${sekmeler.map(([k, ad, n]) => `<button class="sekme" role="tab" aria-selected="${D.sekme === k}" data-is="sekme" data-k="${k}">${ad}${n ? `<span class="rozet">${n}</span>` : ''}</button>`).join('')}</nav></div>` : ''}
      ${serit}
    </header>
    <main class="dis">${D.sekme === 'benim' || D.sekme === 'pano' ? pushKarti() : ''}${icerik()}</main>`
  window.scrollTo(0, kaydir)
}
const taslak = (k, varsayilan = '') => D.taslak[k] ?? varsayilan

// ===== EKİP / Benim işlerim =====
function benimEkrani() {
  const ben = D.ben
  const bugun = istanbulGunu()
  const g = ben.gelis && ben.gelis.tarih === bugun ? ben.gelis : null
  let h = `<section class="kart"><h2>Bugün</h2>
    <div class="iki">
      <button class="btn ${g?.durum === 'geliyor' ? 'iyi secili' : ''}" data-is="gelis" data-d="geliyor">Bugün geliyorum</button>
      <button class="btn ${g?.durum === 'gelemiyorum' || g?.durum === 'gelemiyor' ? 'kotu secili' : ''}" data-is="gelis" data-d="gelemiyor">Bugün gelemiyorum</button>
    </div>
    <div class="alan" style="margin:10px 0 0"><span>Not (isteğe bağlı)</span><input type="text" maxlength="200" data-taslak="gelisNot" value="${esc(taslak('gelisNot', g?.not || ''))}" placeholder="Örnek: 11'de gelirim"></div>
    ${g ? `<p class="kucuk soluk" style="margin:6px 0 0">Bugün için seçimin: <b>${g.durum === 'geliyor' ? 'geliyorum' : 'gelemiyorum'}</b>${g.not ? ' · ' + esc(g.not) : ''} · geri almak için aynı düğmeye yeniden bas</p>` : '<p class="kucuk soluk" style="margin:6px 0 0">Bugün için henüz seçim yapmadın.</p>'}
  </section>`

  if (ben.genelNobet?.gecerli && ben.genelNobetIzni) {
    h += `<section class="kart"><h2>Genel nöbet açık</h2>
      <p class="kucuk soluk" style="margin-top:-4px">Başlanmamış planlardan istediğini al; plan sana atanır. Sayaç ve "Bitti" After Effects panelinde.</p>
      <div class="liste">${D.gnPlanlar.length ? D.gnPlanlar.map((x) => planSatiri({
        anahtar: 'gn:' + x.plan, acil: x.acil, no: x.no, durum: 'bekliyor', aciklama: x.aciklama, sag: esc(x.etiket),
        govde: `<div class="aciklama">${esc(x.aciklama || '')}</div>
          <div class="alt"><span>${esc(x.etiket)}</span><span>Teslim: ${tarihYaz(x.teslim)}</span>${x.sorumlu && x.sorumlu !== '—' ? `<span>Şu an: ${esc(x.sorumlu)}</span>` : ''}</div>
          <button class="btn ana" data-is="isiAl" data-pid="${esc(x.pid)}" data-no="${x.bolum ?? ''}" data-plan="${esc(x.plan)}">İşi al</button>`
      })).join('') : '<div class="bos">Alınabilecek plan yok.</div>'}</div></section>`
  }

  // 21.12 (Aytaç): Görevlerim proje proje; bir projedeyken öbürünün planları görünmez (Hepsi seçilmedikçe)
  const tum = D.gorevler || []
  const pm = new Map(tum.map((x) => [x.pid, x.proje]))
  if (D.ben.yonetim && D.isP && !pm.has(D.isP)) pm.set(D.isP, projeBul(D.isP)?.ad || '—')
  const projeler = [...pm.entries()]
  if (!D.gorevP) D.gorevP = (D.ben.yonetim && D.isP) || al('wp-gorev-proje') || ''
  if (D.gorevP !== '*' && !projeler.some(([id]) => id === D.gorevP)) D.gorevP = (D.ben.yonetim && D.isP) || (projeler[0]?.[0] || '')
  const l = D.gorevP === '*' || projeler.length < 2 ? tum : tum.filter((x) => x.pid === D.gorevP)
  const projeSekme = projeler.length < 2 ? '' : `<div class="bolum-dugmeler" role="tablist" aria-label="Proje" style="margin:0 0 10px">${projeler.map(([id, ad]) => `<button class="sekme bolum-dugme" role="tab" aria-selected="${D.gorevP === id}" data-is="gorevProje" data-k="${esc(id)}">${esc(ad || '—')} <span class="soluk">${tum.filter((x) => x.pid === id).length}</span></button>`).join('')}<button class="sekme bolum-dugme" role="tab" aria-selected="${D.gorevP === '*'}" data-is="gorevProje" data-k="*">Hepsi <span class="soluk">${tum.length}</span></button></div>`
  const acil = l.filter((x) => x.acil)
  const kalan = l.filter((x) => !x.acil)
  const kart = (x) => planSatiri({
    anahtar: 'g:' + x.plan + ':' + (x.rol || '') + ':' + (x.is || ''), acil: x.acil, no: x.no, durum: x.durum, aciklama: x.aciklama,
    sag: esc(x.rol === 'blur' ? 'Blur' : x.rol === 'yardim' ? (x.is || 'Yardım') : kalanYaz(x.teslim)),
    govde: `<div class="kucuk soluk">${esc(x.etiket)}</div>
      ${x.rol === 'blur' ? '<div class="kucuk"><b>Senin işin: Blur</b></div>' : x.rol === 'yardim' ? `<div class="kucuk"><b>Senin işin (Yardım): ${esc(x.is || '')}</b></div>` : ''}
      <div class="aciklama">${esc(x.aciklama || '')}</div>
      ${x.revize ? `<div class="not-kutu"><b>Revize ${esc(x.revize.sayi || '')}</b>${x.revize.not ? ' · ' + esc(x.revize.not) : ''}</div>` : ''}
      <div class="alt"><span>Teslim: ${tarihYaz(x.teslim)}</span><span>${kalanYaz(x.teslim)}</span></div>`
  })
  h += `<section class="kart"><h2>Planlarım <span class="soluk kucuk">(${l.length})</span></h2>
    ${projeSekme}
    ${D.gorevler == null ? '<div class="bos">Yükleniyor…</div>' : !l.length ? `<div class="bos">${D.gorevP && D.gorevP !== '*' && projeler.length > 1 ? esc(pm.get(D.gorevP) || 'Bu proje') + ' projesinde' : 'Şu an'} sana atanmış bitmemiş plan yok.</div>` : `
      <div class="liste">${acil.map(kart).join('')}${acil.length && kalan.length ? '<div class="ayir"></div>' : ''}${kalan.map(kart).join('')}</div>`}
    <p class="kucuk soluk" style="margin:10px 0 0">Sayaç ve "Bitti" After Effects panelinde ya da programda.</p></section>`
  return h
}

// ===== YÖNETİM: Pano =====
function panoEkrani() {
  if (!D.saatler) return '<div class="kart bos">Yükleniyor…</div>'
  const simdi = Date.now()
  const calisanlar = D.saatler.slice().sort((a, b) => String(a.bas).localeCompare(String(b.bas)))
  const aktifKisiler = D.kisiler.filter((k) => k.aktif)
  const bugun = istanbulGunu()
  const gelis = aktifKisiler.map((k) => ({ k, g: k.gelis?.tarih === bugun ? k.gelis : null }))
  const nl = yerelIso(new Date())
  const nobetSimdi = D.ayar.nobetler.filter((n) => !n.bitirildi && n.bas <= nl && nl < n.bit)
  const gn = D.ayar.genelNobet
  const gnAcik = gn && gn.acik && (!gn.bitis || Date.parse(gn.bitis) > simdi)

  let h = `<section class="kart"><div class="ozet-sayilar">
      <div><b>${calisanlar.length}</b><span class="kucuk soluk">şu an çalışıyor</span></div>
      <div><b>${D.acilPlanlar.length}</b><span class="kucuk soluk">acil plan</span></div>
      <div><b>${D.ppSayi}</b><span class="kucuk soluk">post prod bekliyor</span></div>
    </div>
    <p class="kucuk" style="margin:10px 0 0">${nobetSimdi.length ? '☾ Nöbette: <b>' + nobetSimdi.map((n) => esc(kisiAd(n.kisi))).join(', ') + '</b> · ' : ''}${gn ? (gnAcik ? 'Genel nöbet <b>açık</b>' : 'Genel nöbet kapalı') : ''}</p>
  </section>`

  h += `<section class="kart"><h2>Kim çalışıyor</h2>${calisanlar.length ? calisanlar.map((s) => {
    const r = D.panoPlan.get(s.planId)
    const p = projeBul(s.pid || r?.proje_id)
    const kopuk = s.son && simdi - Date.parse(s.son) > 20 * 60000
    const ad = kisiAd(s.kisi)
    return `<div class="calisan"><div class="av" ${kisiRenk(s.kisi) ? `style="background:${kisiRenk(s.kisi)};color:#fff"` : ''}>${esc(ad.slice(0, 1))}</div>
      <div><b>${esc(ad)}</b><div class="kucuk soluk">${esc(projeBolum(p, s.bolumNo ?? r?.bolum_no))} · ${esc(kisaNo(r?.veri?.no))}${s.agId ? ' · Yardım adımı' : ''}</div>
        ${r?.veri?.aciklama ? `<div class="kucuk">${esc(String(r.veri.aciklama).slice(0, 120))}</div>` : ''}
        ${kopuk ? `<div class="kucuk" style="color:var(--rev)">Son görülme ${tarihYaz(s.son)} (program kapanmış olabilir)</div>` : ''}</div>
      <div class="sure"><span class="nokta ${kopuk ? 'kirmizi' : ''}"></span>${sureYaz(simdi - Date.parse(s.bas))}</div></div>`
  }).join('') : '<div class="bos">Şu an açık sayaç yok.</div>'}</section>`

  h += `<section class="kart"><h2>Bugün kim geliyor</h2>${gelis.map(({ k, g }) => `
    <div class="satir" style="padding:6px 0;border-bottom:1px solid var(--cizgi)">
      <span class="nokta ${!g ? 'gri' : g.durum === 'geliyor' ? '' : 'kirmizi'}"></span><b>${esc(k.ad)}</b>
      <span class="soluk kucuk">${!g ? 'bilgi yok' : g.durum === 'geliyor' ? 'geliyor' : 'gelemiyor'}${g?.not ? ' · ' + esc(g.not) : ''}</span>
    </div>`).join('')}</section>`

  h += `<section class="kart"><h2>Acil planlar</h2>${D.acilPlanlar.length ? `<div class="liste">${D.acilPlanlar.map((r) => `
    <div class="plan acil"><div class="bas"><span class="acil-yazi">ACİL</span><span class="no">${esc(kisaNo(r.veri.no))}</span><span class="proje">${esc(projeBolum(projeBul(r.proje_id), r.bolum_no))}</span>${durumRozet(r.veri.durum)}</div>
      <div class="aciklama">${esc(r.veri.aciklama || '')}</div><div class="alt"><span>Sorumlu: ${renkliAd(r.veri.sorumlular?.[0])}</span></div></div>`).join('')}</div>` : '<div class="bos">Acil plan yok.</div>'}</section>`
  return h
}

// ===== YÖNETİM: İşler =====
// ===== 25.11 (Aytaç): web'den yeni proje ve yeni bölüm =====
// Ortak veriye yazılır (webKurulum: true); klasörler ve post prod sheet'i sheet'i kontrol eden bilgisayarda (Pipeline açık, Google'a
// bağlı) bir dakika içinde kendiliğinden kurulur. Biçim masaüstündeki projeEkle / bolumEkle ile aynı.
const TURLER = [['dizi', 'TV dizisi (haftalık)'], ['platform', 'Platform (Netflix vb.)'], ['sinema', 'Sinema'], ['tvfilm', 'TV filmi'], ['reklam', 'Reklam'], ['klip', 'Klip']]
const BOLUMLU = (t) => t === 'dizi' || t === 'platform'
const asciiBuyuk = (ad) => String(ad || '').trim().replace(/[çğıiöşüÇĞİÖŞÜ]/g, (c) => ({ ç: 'C', ğ: 'G', ı: 'I', i: 'I', ö: 'O', ş: 'S', ü: 'U', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' })[c]).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const gunEkle = (t, g) => { const d = tarihAl(t)?.d ? new Date(tarihAl(t).d) : null; if (!d) return ''; d.setDate(d.getDate() + g); return yerelIso(d) }
const KURULUM_NOTU = 'Klasörler ve post prod sheet\'i, sheet\'i kontrol eden bilgisayarda (Pipeline açık olmalı) bir dakika içinde kendiliğinden açılır.'

function yeniBolumFormu(p) {
  const son = p.bolumler[p.bolumler.length - 1]
  const no = son ? son.no + 1 : 1
  const oneri = son?.teslim ? gunEkle(son.teslim, 7) : ''
  return `<section class="kart"><h2>Yeni bölüm: ${esc(p.ad)} · ${bolumKisa(no)}</h2>
    ${son?.teslim ? `<p class="kucuk soluk" style="margin:0 0 8px">${bolumKisa(son.no)} teslimi ${tarihYaz(son.teslim)}. Önerilen: bir hafta sonrası, aynı saat.</p>` : ''}
    <label class="alan"><span>${bolumKisa(no)} teslimi</span><input type="datetime-local" data-taslak="ybTeslim" value="${esc(taslak('ybTeslim', oneri))}"></label>
    ${p.tur === 'dizi' ? `<label class="satir" style="gap:8px;margin:8px 0"><input type="checkbox" data-taslak="ybHaftalik" ${taslak('ybHaftalik', !p.haftalik) ? 'checked' : ''}> Bundan sonra haftalık düzen bu olsun</label>` : ''}
    <p class="kucuk soluk">${KURULUM_NOTU}</p>
    <div class="satir" style="gap:8px"><button class="btn" data-is="yeniForm" data-k="">Vazgeç</button><button class="btn ana" data-is="bolumAc" data-pid="${esc(p.id)}" data-no="${no}">${bolumKisa(no)}'ü aç</button></div>
  </section>`
}
function yeniProjeFormu() {
  const tur = taslak('ypTur', 'dizi')
  const enBuyuk = Math.max(0, ...D.tumProjeNo)
  return `<section class="kart"><h2>Yeni proje</h2>
    <div class="iki">
      <label class="alan"><span>Proje adı</span><input data-taslak="ypAd" value="${esc(taslak('ypAd'))}" placeholder="GÜLLER VE GÜNAHLAR"></label>
      <label class="alan"><span>Müşteri / yapım</span><input data-taslak="ypMusteri" value="${esc(taslak('ypMusteri'))}" placeholder="NGM"></label>
      <label class="alan"><span>Tür</span><select data-taslak="ypTur" data-degis="yeniciz">${TURLER.map(([k, a]) => `<option value="${k}" ${k === tur ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label class="alan"><span>Proje no (klasör numarası)</span><input type="number" min="1" data-taslak="ypNo" value="${esc(taslak('ypNo', String(enBuyuk + 1)))}"></label>
      ${BOLUMLU(tur) ? `<label class="alan"><span>Çalışılacak ilk bölüm no</span><input type="number" min="1" data-taslak="ypBolum" value="${esc(taslak('ypBolum', '1'))}"></label>` : ''}
      <label class="alan"><span>${BOLUMLU(tur) ? 'İlk bölümün teslimi' : 'Teslim tarihi'}</span><input type="datetime-local" data-taslak="ypTeslim" value="${esc(taslak('ypTeslim'))}"></label>
      ${tur === 'reklam' ? `<label class="alan"><span>Versiyonlar (virgülle)</span><input data-taslak="ypVersiyon" value="${esc(taslak('ypVersiyon'))}" placeholder="OKUL, MARKET"></label>` : ''}
    </div>
    <div style="display:grid;gap:6px;margin:10px 0">
      ${tur === 'dizi' ? `<label class="satir" style="gap:8px"><input type="checkbox" data-taslak="ypHaftalik" ${taslak('ypHaftalik', true) ? 'checked' : ''}> Haftalık (her hafta aynı gün ve saat)</label>` : ''}
      <label class="satir" style="gap:8px"><input type="checkbox" data-taslak="ypNetflix" ${taslak('ypNetflix', tur === 'platform') ? 'checked' : ''}> Netflix kuralları (görseller Drive'a / buluta gitmez)</label>
      <label class="satir" style="gap:8px"><input type="checkbox" data-taslak="ypSheet" ${taslak('ypSheet', true) ? 'checked' : ''}> Post prod sheet'i açılsın (bölüm başına)</label>
    </div>
    <p class="kucuk soluk">Klasör adı: <b>${esc(taslak('ypAd') ? `${String(taslak('ypNo', String(enBuyuk + 1))).padStart(2, '0')}-${asciiBuyuk(taslak('ypAd'))}` : '—')}</b> · ekip: bütün ekip (freelance hariç; programdan değiştirilir). ${KURULUM_NOTU} Var olan bir klasörü bağlamak programdan yapılır.</p>
    <div class="satir" style="gap:8px"><button class="btn" data-is="yeniForm" data-k="">Vazgeç</button><button class="btn ana" data-is="projeAc">Projeyi aç</button></div>
  </section>`
}

// 21.12 (Aytaç): "+ Yeni bölüm" her yerde bölüm düğmelerinin sonunda (İşler ve Post prod); basınca İşler'de bölüm formu açılır
const yeniBolumDugmesi = (p, bolumler) => p && bolumler && D.ben?.yonetim ? `<button class="sekme bolum-dugme yeni-bolum" data-is="yeniBolumAc" title="Bu projeye yeni bölüm aç">+ Yeni bölüm (${bolumKisa((bolumler[bolumler.length - 1]?.no || 0) + 1)})</button>` : ''
function islerEkrani() {
  const p = projeBul(D.isP)
  const bolumler = Array.isArray(p?.bolumler) ? p.bolumler : null
  // 21.12 (Aytaç): "+ Yeni bölüm" bölüm düğmelerinin sonunda; "+ Yeni proje" üstteki proje menüsünde (proje yoksa burada)
  const yeniDugmeler = p ? '' : `<div class="satir" style="gap:8px;margin:0 0 10px;flex-wrap:wrap"><button class="btn" data-is="yeniForm" data-k="proje">+ Yeni proje</button></div>`
  const yeniBolumDugme = yeniBolumDugmesi(p, bolumler)
  if (D.form === 'proje') return yeniDugmeler + yeniProjeFormu()
  if (D.form === 'bolum' && p && bolumler) return yeniDugmeler + yeniBolumFormu(p)
  const kilit = kilitAcik()
  let h = yeniDugmeler + `<section class="kart kilit-kart ${kilit ? 'acik' : ''}"><div class="satir" style="justify-content:space-between;gap:10px;flex-wrap:wrap">
      <span>${kilit ? `🔓 <b>Değişiklik açık</b> <span class="kucuk soluk">· ${Math.max(1, Math.ceil((D.kilitBitis - Date.now()) / 60e3))} dk sonra kendiliğinden kilitlenir. Bir planı değiştirmek için satırını açıp “Bu planı değiştireceğim” kutusunu işaretle.</span>` : '🔒 <b>Kilitli</b> <span class="kucuk soluk">· planlar yalnızca görüntüleniyor; yanlışlıkla değişmez.</span>'}</span>
      <button class="btn ${kilit ? '' : 'ana'}" data-is="kilit">${kilit ? 'Kilitle' : 'Kilidi aç'}</button></div></section>
    <section class="kart">
      ${bolumler ? bolumDugmeleri(bolumler, D.isB, 'is', yeniBolumDugme) : ''}
    <div class="satir">${[['acik', 'Bitmemiş'], ['acil', 'Acil'], ['hepsi', 'Hepsi']].map(([k, ad]) => `<button class="sekme" aria-selected="${D.isSuz === k}" data-is="isSuz" data-k="${k}">${ad}</button>`).join('')}</div>
    ${p ? `<p class="kucuk soluk" style="margin:8px 0 0">Teslim: ${tarihYaz((bolumler ? bolumler.find((b) => String(b.no) === String(D.isB))?.teslim : null) || p.teslim || p.genelTeslim)}</p>` : ''}
  </section>`
  if (!p) return h + '<div class="kart bos">Açık proje yok.</div>'
  if (!D.planlar) return h + '<div class="kart bos">Yükleniyor…</div>'
  // Ek plate'ler ana planın satırında görünür (masaüstündeki gibi); ana planı bu bölümde yoksa ayrı satır kalır.
  const idler = new Set(D.planlar.map((r) => r.id))
  const ekler = new Map()
  for (const r of D.planlar) {
    const ana = r.veri.anaPlan?.id
    if (ana && idler.has(ana)) ekler.set(ana, [...(ekler.get(ana) || []), r])
  }
  const liste = D.planlar.filter((r) => !(r.veri.anaPlan?.id && idler.has(r.veri.anaPlan.id)))
    .filter((r) => D.isSuz === 'hepsi' || (D.isSuz === 'acil' ? r.veri.acil && r.veri.durum !== 'iptal' : !BITMIS.includes(r.veri.durum)))
  const aktif = D.kisiler.filter((k) => k.aktif)
  h += `<section class="liste">${liste.length ? liste.map((r) => {
    const v = r.veri
    const ek = !!v.anaPlan
    const iptal = v.durum === 'iptal'
    const sorumlu = v.sorumlular?.[0] || ''
    const kisiSecenek = [...(sorumlu && !aktif.some((k) => k.id === sorumlu) ? [{ id: sorumlu, ad: kisiAd(sorumlu) + ' (pasif)' }] : []), ...aktif]
    const ref = `data-pid="${esc(r.proje_id)}" data-no="${r.bolum_no ?? ''}" data-plan="${esc(r.id)}"`
    return planSatiri({
      anahtar: 'i:' + r.id, acil: v.acil, iptal, no: v.no, durum: v.durum, aciklama: v.aciklama, renk: kisiRenk(sorumlu),
      sag: onizlemeDugme(r) + (ek ? 'ek plate · ' + renkliAd(sorumlu) : renkliAd(sorumlu)) + (ekler.get(r.id)?.length ? ` <span class="soluk">+${ekler.get(r.id).length} ek plate</span>` : ''),
      govde: `${ek ? '<span class="kucuk soluk">ek plate</span>' : ''}
      ${(ekler.get(r.id) || []).map((e) => `<div class="kucuk soluk">↳ ${esc(kisaNo(e.veri.no))} · ek plate · ${esc(e.veri.aciklama || '')}</div>`).join('')}
      ${v.durum === 'revize' && v.revize ? `<div class="not-kutu"><b>Revize ${esc(v.revize.sayi || '')}</b>${v.revize.not ? ' · ' + esc(v.revize.not) : ''}</div>` : ''}
      ${v.revize?.sayi ? revizeListesi(r) : ''}
      ${v.animasalNot ? `<div class="kucuk soluk">Animasal notu: ${esc(v.animasalNot)}</div>` : ''}
      <div class="alt"><span>Sorumlu: ${renkliAd(sorumlu)}</span>${v.sorumlular?.[1] ? `<span>Blur: ${renkliAd(v.sorumlular[1])}</span>` : ''}${v.sonDegisim ? `<span>Son değişiklik: ${esc(kisiAd(v.sonDegisim.kisi))} · ${tarihYaz(v.sonDegisim.zaman)}</span>` : ''}</div>
      ${ek ? '<p class="kucuk soluk" style="margin:0">Ek plate ana planın sorumlusuyla birlikte değişir.</p>' : iptal ? '<p class="kucuk soluk" style="margin:0">İptal edilmiş plan webde değiştirilmez.</p>' : !kilit ? '<p class="kucuk soluk" style="margin:0">🔒 Değiştirmek için en üstteki kilidi aç.</p>' : `
      <label class="satir-onay"><input type="checkbox" data-degis="satirOnay" data-plan="${esc(r.id)}" ${D.satirAcik.has(r.id) ? 'checked' : ''}> Bu planı değiştireceğim</label>
      <fieldset class="kontrol-kap" ${D.satirAcik.has(r.id) ? '' : 'disabled'}>
      <div class="kontroller">
        <label class="alan"><span>Durum</span><select data-degis="planDurum" ${ref}>${DURUM_SECIM.map((d) => `<option value="${d}" ${d === (v.durum || 'bekliyor') ? 'selected' : ''}>${DURUM_YAZI[d]}</option>`).join('')}</select></label>
        <label class="alan"><span>Sorumlu</span><select data-degis="planSorumlu" ${ref}>${sorumlu ? '' : '<option value="" selected>— seç —</option>'}${kisiSecenek.map((k) => `<option value="${esc(k.id)}" ${k.id === sorumlu ? 'selected' : ''}>${esc(k.ad)}</option>`).join('')}</select></label>
      </div>
      <button class="btn ${v.acil ? '' : 'kotu'}" data-is="planAcil" data-acil="${v.acil ? '0' : '1'}" ${ref}>${v.acil ? 'Acilden çıkar' : 'Acil yap'}</button>
      ${v.durum === 'revize' && v.revize ? `<label class="alan" style="margin:4px 0 0"><span>Revize notu</span><textarea data-taslak="rn:${esc(r.id)}" maxlength="1000">${esc(taslak('rn:' + r.id, v.revize.not || ''))}</textarea></label>
        <button class="btn" data-is="revizeNot" ${ref}>Revize notunu kaydet</button>` : ''}
      </fieldset>`}`
    })
  }).join('') : '<div class="kart bos">Bu süzgeçte plan yok.</div>'}</section>`
  return h
}

// ===== YÖNETİM: Post prod =====
function ppOrtakAciklama(i) {
  if (i.tur === 'brief') {
    const pb = D.ppPlanBilgi.get(i.plan_id) || {}
    const v = i.veri || {}
    const bitti = ['bitti', 'kontrolde', 'onay', 'teslim'].includes(pb.durum)
    return `<div class="kucuk" style="margin:4px 0"><div><span class="soluk">Şimdiki açıklama:</span> ${pb.aciklama ? esc(pb.aciklama) : '<span class="soluk">(boş)</span>'}</div><div><span class="soluk">Post prod'un yazdığı:</span> <b>${esc(v.aciklama || '')}</b></div></div>
      <div class="kucuk soluk">Bu plan üzerinde çalışılmaya başlandığı için açıklama kendiliğinden değişmedi; kararı sen veriyorsun. Kabul edersen açıklama değişir${bitti ? ', plan bittiği için revizeye döner' : ''} ve sorumluya bildirilir. Reddedersen plan olduğu gibi kalır.</div>`
  }
  if (i.tur === 'teslim-tarihi') return '<div class="kucuk soluk">Post prod teslim tarihini bizim tahminimizden erkene çekmek istiyor (ya da tahmin girilmemiş); kararı sen veriyorsun. Reddedersen tarih değişmez.</div>'
  if (i.tur === 'acil') return '<div class="kucuk soluk">Post prod bu bölümde işaretleyebileceği acil sayısını aştı; kararı sen veriyorsun. Reddedersen plan acil olmaz.</div>'
  return '<div class="kucuk soluk">Post prod\'un bu isteği senin kararını bekliyor. Reddedersen hiçbir şey değişmez.</div>'
}
function ppIstekYazi(i) {
  const pn = i.plan_id ? kisaNo(D.ppNo.get(i.plan_id)) : ''
  const v = i.veri || {}
  return i.tur === 'acil' ? `${pn} planını ${v.acil === false ? 'acilden çıkarmak' : 'ACİL'} istiyor`
    : i.tur === 'teslim-tarihi' ? `teslim tarihini ${tarihYaz(v.tarih)} yapmak istiyor`
    : i.tur === 'karar' ? `${pn} planını ${PP_KARAR[v.karar] || v.karar}${v.not ? `: “${v.not}”` : ''}`
    : i.tur === 'kalanlari-onayla' ? `kalan ${(v.planlar || []).length} planı onayladı`
    : i.tur === 'link' ? `${v.tanitim ? 'tanıtım ' : ''}linki ekledi`
    : i.tur === 'brief' ? (i.plan_id ? `${pn} planının açıklamasını değiştirmek istiyor` : `${v.no || ''} planını eklemek istiyor: “${v.aciklama || ''}”`) : PP_TUR[i.tur] || i.tur
}
// ---- 17.12: post prod sayfasının karşılığı ----
// Post prod'un gördüğü durum (sunucudaki musteri_durum + sayfanın gorunenDurum'u ile aynı kural)
const PP_DURUM = { sira: ['Sırada', 'd-bekliyor'], cal: ['Çalışılıyor', 'd-calisiliyor'], oniz: ['Önizlemede', 'd-bitti'], gon: ['Gönderildi · onay bekliyor', 'd-bitti'], rev: ['Revizede', 'd-revize'], ok: ['Onaylandı', 'd-onay'], eks: ['Eksik', 'd-eksik'], ipt: ['İptal', 'd-iptal'] }
const PP_SUZ = [['hepsi', 'Hepsi'], ['gon', 'Onay bekliyor'], ['rev', 'Revizede'], ['ok', 'Onaylandı'], ['eks', 'Eksik'], ['kalan', "Animasal'da"], ['ipt', 'İptal']]
function ppDurumu(v) {
  if (v.durum === 'iptal') return 'ipt'
  if (v.musteriEksik && typeof v.musteriEksik === 'object') return 'eks'
  if (v.durum === 'onay' || (v.durum === 'teslim' && v.musteriOnay)) return 'ok'
  const revSheet = /REV|DUZELT|DÜZELT/.test(String(v.sheet?.musteriDurum || '').toUpperCase()) && (v.render?.musteriye || '') <= (v.revize?.zaman || '9999')
  if ((revSheet || (v.durum === 'revize' && v.revize?.musteri)) && !['onay', 'teslim'].includes(v.durum)) return 'rev'
  if (v.render?.musteriye || v.durum === 'teslim' || v.teslimLink) return v.teslimLink || v.durum === 'teslim' ? 'gon' : v.onizleme?.acik ? 'oniz' : 'cal'
  return v.durum === 'bekliyor' || !v.durum ? 'sira' : 'cal'
}
const ppSuzUyar = (s, k) => k === 'hepsi' || (k === 'kalan' ? ['sira', 'cal', 'oniz'].includes(s) : s === k)
function ppCevrimiciKart() {
  const kisiAdiPP = (x) => {
    const p = projeBul(x.proje_id)
    const k = (p?.postProd?.kisiler || []).find((y) => y.eposta === x.eposta)?.ad || x.eposta
    return x.kim ? `${x.kim} · ${k}` : k
  }
  const l = D.ppCc.filter((x) => x.proje_id === D.isP).map((x) => ({ ...x, simdi: Date.now() - Date.parse(x.son) < 90e3 }))
  const simdi = l.filter((x) => x.simdi)
  const son = l.filter((x) => !x.simdi).slice(0, 4)
  return `<section class="kart"><h2>Post prod sayfasında kim var</h2>
    ${simdi.length ? simdi.map((x) => `<p style="margin:4px 0"><span class="nokta"></span><b>${esc(kisiAdiPP(x))}</b> <span class="kucuk soluk">· sayfada ${sureYaz(Date.now() - Date.parse(x.ilk || x.son))}</span></p>`).join('') : '<p class="kucuk soluk" style="margin:4px 0">Şu an sayfada kimse yok.</p>'}
    ${son.length ? `<div class="ayir"></div>${son.map((x) => `<p class="kucuk" style="margin:3px 0"><span class="nokta gri"></span>${esc(kisiAdiPP(x))} <span class="soluk">· son görülme ${tarihYaz(x.son)}</span></p>`).join('')}` : ''}
  </section>`
}
function ppPlanlarKart() {
  const p = projeBul(D.isP)
  const bolumler = Array.isArray(p?.bolumler) ? p.bolumler : null
  let h = `<section class="kart"><h2>Planlar · post prod'un gördüğü</h2>
    ${bolumler ? bolumDugmeleri(bolumler, D.ppB, 'pp', yeniBolumDugmesi(p, bolumler)) : ''}`
  if (!p) return h + '<div class="bos">Açık proje yok.</div></section>'
  if (!D.ppPlanlar) return h + '<div class="bos">Yükleniyor…</div></section>'
  const idler = new Set(D.ppPlanlar.map((r) => r.id))
  const ekler = new Map()
  for (const r of D.ppPlanlar) { const a = r.veri.anaPlan?.id; if (a && idler.has(a)) ekler.set(a, [...(ekler.get(a) || []), r]) }
  const hepsi = D.ppPlanlar.filter((r) => !(r.veri.anaPlan?.id && idler.has(r.veri.anaPlan.id))).map((r) => ({ r, s: ppDurumu(r.veri) }))
  const say = Object.fromEntries(PP_SUZ.map(([k]) => [k, hepsi.filter((x) => ppSuzUyar(x.s, k)).length]))
  h += `<div class="satir" style="flex-wrap:wrap;gap:6px;margin-top:8px">${PP_SUZ.filter(([k]) => k === 'hepsi' || say[k]).map(([k, ad]) => `<button class="sekme" aria-selected="${D.ppSuz === k}" data-is="ppSuz" data-k="${k}">${ad} <span class="soluk">${say[k]}</span></button>`).join('')}</div>
    <div class="satir" style="justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:8px"><span class="kucuk soluk">Durumlar post prod sayfasındakiyle aynı. Bu liste yalnızca gösterir.</span>
      <button class="btn" data-is="planDuzenle">✎ Planları düzenle</button></div></section>`
  const liste = hepsi.filter((x) => ppSuzUyar(x.s, D.ppSuz))
  // Önce post prod'un ilgi isteyenleri: revize, eksik, onay bekleyen; sonra numara sırası
  const oncelik = { rev: 0, eks: 1, gon: 2 }
  liste.sort((a, b) => ((oncelik[a.s] ?? 9) - (oncelik[b.s] ?? 9)) || noSirasi(a.r, b.r))
  h += `<section class="liste">${liste.length ? liste.map(({ r, s }) => {
    const v = r.veri
    const [ad, sinif] = PP_DURUM[s]
    const ppNot = s === 'eks' ? v.musteriEksik?.not : s === 'rev' ? (v.revize?.not || v.sheet?.musteriNotu) : ''
    const sorumlu = v.sorumlular?.[0] || ''
    const onay = s === 'ok' ? (v.otoOnay ? 'otomatik onay (teslimden sonra)' : typeof v.musteriOnay === 'string' ? 'onay: ' + tarihYaz(v.musteriOnay) : '') : ''
    return `<details class="plan satirli ${v.acil && s !== 'ipt' ? 'acil' : ''} ${s === 'ipt' ? 'iptal' : ''}" data-ac="pp:${esc(r.id)}" ${D.acik.has('pp:' + r.id) ? 'open' : ''}>
      <summary class="plan-satir">${v.acil && s !== 'ipt' ? '<span class="acil-yazi">ACİL</span>' : ''}<span class="no">${esc(kisaNo(v.no))}</span><span class="durum ${sinif}">${esc(ad)}</span><span class="kisa">${esc(v.aciklama || '')}</span><span class="sag-bilgi">${onizlemeDugme(r)}${v.tanitim ? 'tanıtım · ' : ''}${renkliAd(sorumlu)}</span></summary>
      <div class="plan-govde">
        ${(ekler.get(r.id) || []).map((e) => `<div class="kucuk soluk">↳ ${esc(kisaNo(e.veri.no))} · ek plate · ${esc(e.veri.aciklama || '')}</div>`).join('')}
        ${ppNot ? `<div class="not-kutu"><b>Post prod notu</b> · ${esc(ppNot)}</div>` : ''}
        ${revizeListesi(r)}
        ${v.animasalNot ? `<div class="kucuk soluk">Animasal notu: ${esc(v.animasalNot)}</div>` : ''}
        <div class="alt"><span>Bizde: ${durumRozet(v.durum)}</span><span>Sorumlu: ${renkliAd(sorumlu)}</span>${v.revize?.sayi ? `<span>Revize ${esc(v.revize.sayi)}</span>` : ''}${onay ? `<span>${onay}</span>` : ''}${v.teslimLink?.zaman ? `<span>Gönderildi: ${tarihYaz(v.teslimLink.zaman)}</span>` : ''}</div>
        <button class="btn" data-is="ppAc" data-pid="${esc(r.proje_id)}" data-no="${r.bolum_no ?? ''}" data-plan="${esc(r.id)}">Bu plan hakkında post prod'a yaz</button>
      </div></details>`
  }).join('') : '<div class="kart bos">Bu süzgeçte plan yok.</div>'}</section>`
  return h
}
function ppEkrani() {
  if (!D.ppIstek) return '<div class="kart bos">Yükleniyor…</div>'
  const etiket = (pid, no) => projeBolum(projeBul(pid), no) || pid
  if (D.ppSohbet) {
    const p = projeBul(D.ppSohbet)
    return `<section class="kart"><div class="satir" style="justify-content:space-between"><h2 style="margin:0">${esc(p?.ad || '')} · post prod mesajları</h2><button class="btn" data-is="ppKapat">Geri</button></div>
      <div class="mesajlar" id="sohbet" style="margin-top:10px">${D.ppSohbetListe.length ? D.ppSohbetListe.map((m) => `
        <div class="msj ${m.taraf === 'animasal' ? 'ben' : 'karsi'}"><div class="kim">${esc(m.taraf === 'animasal' ? (m.ad || 'Animasal') : (m.ad || m.yazan))}${m.bolum_no != null ? ' · ' + bolumKisa(m.bolum_no) : ''}${m.plan_id && D.ppNo.get(m.plan_id) ? ' · ' + esc(kisaNo(D.ppNo.get(m.plan_id))) : ''} · ${tarihYaz(m.zaman)}</div><div class="metin">${esc(m.metin)}</div></div>`).join('') : '<div class="bos">Henüz mesaj yok.</div>'}</div>
      <label class="alan" style="margin-top:10px"><span>Post prod'a yaz</span><textarea data-taslak="pp:${esc(D.ppSohbet)}" maxlength="4000">${esc(taslak('pp:' + D.ppSohbet))}</textarea></label>
      <div class="iki"><button class="btn ana" data-is="ppGonder">Gönder</button><button class="btn" data-is="ppOkundu" data-pid="${esc(D.ppSohbet)}">Okundu</button></div></section>`
  }
  if (!D.projeler.length) return '<div class="kart bos">Açık proje yok.</div>'
  const bu = (x) => x.proje_id === D.isP
  const bekleyen = (pid) => D.ppIstek.filter((i) => i.proje_id === pid && i.durum === 'ortak').length + D.ppMesaj.filter((m) => m.proje_id === pid && m.taraf === 'musteri' && !m.okundu_animasal).length
  const digerBekleyen = D.projeler.filter((x) => x.id !== D.isP && bekleyen(x.id))
  const projeSecimi = `<p class="kucuk soluk" style="margin:0 0 10px">${esc(projeBul(D.isP)?.ad || '')} · yalnızca bu proje. Proje değiştirmek için en üstteki proje menüsü.${digerBekleyen.length ? ` <b style="color:var(--eks)">Başka projede de bekleyen var: ${esc(digerBekleyen.map((x) => x.ad).join(', '))}.</b>` : ''}</p>`
  const ortak = D.ppIstek.filter((i) => bu(i) && i.durum === 'ortak')
  const karsi = D.ppIstek.filter((i) => bu(i) && i.durum === 'karsi')
  const okunmamis = new Map()
  for (const m of D.ppMesaj.slice().reverse()) if (bu(m)) if (m.taraf === 'musteri' && !m.okundu_animasal) okunmamis.set(m.proje_id, [...(okunmamis.get(m.proje_id) || []), m])
  let h = projeSecimi + ppCevrimiciKart() + `<section class="kart"><h2>Kararınızı bekleyenler <span class="soluk kucuk">(${ortak.length})</span></h2>${ortak.length ? `<div class="liste">${ortak.map((i) => {
    const tarihIstegi = i.tur === 'teslim-tarihi'
    const kilit = tarihIstegi && !D.ben.tamYetki
    return `<div class="plan ${i.tur === 'acil' ? 'acil' : ''}"><div class="bas"><span class="proje">${esc(etiket(i.proje_id, i.bolum_no))}</span><span class="kucuk soluk">${tarihYaz(i.zaman)}</span></div>
      <div><b>${esc(i.ad || i.eposta)}</b> ${esc(ppIstekYazi(i))}</div>
      ${ppOrtakAciklama(i)}
      <label class="alan" style="margin:4px 0 0"><span>Karşı öneri / not</span><input type="text" maxlength="1000" data-taslak="ko:${i.id}" value="${esc(taslak('ko:' + i.id))}"></label>
      <div class="iki"><button class="btn iyi" data-is="ppCevap" data-tur="kabul" data-id="${i.id}" ${kilit ? 'disabled' : ''}>Kabul et</button><button class="btn kotu" data-is="ppCevap" data-tur="red" data-id="${i.id}">Reddet</button></div>
      <button class="btn" data-is="ppCevap" data-tur="karsi" data-id="${i.id}">Karşı öneri gönder</button>
      <button class="btn" data-is="ppKaldir" data-id="${i.id}" data-durum="ortak" title="Bu isteği post prod değil biz girdiysek: istek kapanır, iki sayfadan da kalkar; hiçbir tarih / plan değişmez">Kaldır · yanlış girildi</button>
      ${kilit ? '<p class="kucuk soluk" style="margin:0">Teslim tarihi isteğini kabul etmek tam yetki ister.</p>' : ''}</div>`
  }).join('')}</div>` : '<div class="bos">Bekleyen karar yok.</div>'}</section>`

  h += ppPlanlarKart()
  h += `<section class="kart"><h2>Okunmamış mesajlar</h2>${okunmamis.size ? `<div class="liste">${[...okunmamis].map(([pid, l]) => {
    const son = l[l.length - 1]
    return `<div class="plan"><div class="bas"><span class="proje">${esc(etiket(pid, son.bolum_no))}</span><span class="kucuk soluk">${tarihYaz(son.zaman)}</span>${l.length > 1 ? `<span class="rozet">${l.length}</span>` : ''}</div>
      <div><b>${esc(son.ad || son.yazan)}</b>: “${esc(String(son.metin).slice(0, 300))}”</div>
      <div class="iki"><button class="btn ana" data-is="ppAc" data-pid="${esc(pid)}" data-no="${son.bolum_no ?? ''}" data-plan="${esc(son.plan_id || '')}">Cevapla</button><button class="btn" data-is="ppOkundu" data-pid="${esc(pid)}">Okundu</button></div></div>`
  }).join('')}</div>` : '<div class="bos">Okunmamış mesaj yok.</div>'}
    <div class="ayir"></div>
    <button class="btn" data-is="ppAc" data-pid="${esc(D.isP)}" data-no="" data-plan="">Bu projenin post prod yazışmasını aç</button></section>`

  if (karsi.length) h += `<section class="kart"><h2>Post prod'un cevabı bekleniyor</h2>${karsi.map((i) => `<p class="kucuk" style="margin:4px 0">${esc(etiket(i.proje_id, i.bolum_no))} · <b>${esc(i.ad || i.eposta)}</b> · ${esc(PP_TUR[i.tur] || i.tur)}: karşı öneri gönderildi${i.cevap?.metin ? ` (“${esc(i.cevap.metin)}”)` : ''} <button class="btn kucuk-btn" data-is="ppKaldir" data-id="${i.id}" data-durum="karsi">Kaldır</button></p>`).join('')}</section>`

  const akis = [
    ...D.ppIstek.filter((i) => bu(i) && Date.parse(i.zaman) > Date.now() - GUN).map((i) => ({ z: i.zaman, pid: i.proje_id, no: i.bolum_no, metin: `${i.ad || i.eposta} · ${ppIstekYazi(i)}${i.durum === 'red' ? ' · reddedildi' : ''}` })),
    ...D.ppMesaj.filter((m) => bu(m) && Date.parse(m.zaman) > Date.now() - GUN).map((m) => ({ z: m.zaman, pid: m.proje_id, no: m.bolum_no, metin: `${m.taraf === 'animasal' ? (m.ad || 'Animasal') + ' → post prod' : m.ad || m.yazan}: “${String(m.metin).slice(0, 120)}”` }))
  ].sort((a, b) => String(b.z).localeCompare(String(a.z)))
  h += `<section class="kart"><h2>Son 24 saat</h2>${akis.length ? akis.map((x) => `<p class="kucuk" style="margin:4px 0"><span class="soluk">${tarihYaz(x.z)} · ${esc(etiket(x.pid, x.no))}</span><br>${esc(x.metin)}</p>`).join('') : '<div class="bos">Son 24 saatte bir şey yok.</div>'}</section>`
  return h
}

// ===== YÖNETİM: Mesajlar (ekiple) =====
const dmKanal = (a, b) => 'dm:' + [a, b].sort().join(':')
function kanallar() {
  const l = [{ k: 'genel', ad: '# genel' }, ...D.projeler.map((p) => ({ k: 'p:' + p.id, ad: '# ' + p.ad }))]
  for (const k of D.kisiler) if (k.aktif && k.id !== D.ben.id) l.push({ k: dmKanal(D.ben.id, k.id), ad: '@ ' + k.ad })
  return l
}
function mesajEkrani() {
  const l = kanallar()
  if (!l.some((x) => x.k === D.kanal)) D.kanal = 'genel'
  return `<section class="kart"><label class="alan"><span>Kanal</span><select data-degis="kanal">${l.map((x) => `<option value="${esc(x.k)}" ${x.k === D.kanal ? 'selected' : ''}>${esc(x.ad)}</option>`).join('')}</select></label>
    <div class="mesajlar" id="kanalMesajlar">${D.kanalMesaj == null ? '<div class="bos">Yükleniyor…</div>' : D.kanalMesaj.length ? D.kanalMesaj.map((m) => `
      <div class="msj ${m.yazan === D.ben.id ? 'ben' : ''}"><div class="kim">${esc(kisiAd(m.yazan))} · ${tarihYaz(m.zaman)}${m.yonetim ? ' · yönetim' : ''}</div><div class="metin">${esc(m.metin)}</div></div>`).join('') : '<div class="bos">Bu kanalda mesaj yok.</div>'}</div>
    <label class="alan" style="margin-top:10px"><span>Mesaj</span><textarea data-taslak="m:${esc(D.kanal)}" maxlength="4000">${esc(taslak('m:' + D.kanal))}</textarea></label>
    <label class="kutu"><input type="checkbox" data-taslak="myon" ${taslak('myon') === true ? 'checked' : ''}> Yönetim olarak gönder (ekranın ortasında görünür)</label>
    <button class="btn ana genis" data-is="mesajGonder">Gönder</button></section>`
}

// ===== YÖNETİM: Nöbet =====
function nobetEkrani() {
  const nl = yerelIso(new Date())
  const gn = D.ayar.genelNobet
  const gnAcik = gn && gn.acik && (!gn.bitis || Date.parse(gn.bitis) > Date.now())
  let h = `<section class="kart"><h2>Genel nöbet</h2>${gn ? `
      <p style="margin:0 0 10px">Şu an: <b>${gnAcik ? 'açık' : 'kapalı'}</b>${gnAcik && gn.kisi ? ' · genel nöbetçi: ' + esc(kisiAd(gn.kisi)) : ''}${gnAcik && gn.bitis ? ' · ' + tarihYaz(gn.bitis) + "'e kadar" : ''}</p>
      <p class="kucuk soluk">${gn.acik ? `Açan: ${esc(kisiAd(gn.acan))} · ${tarihYaz(gn.acilis)}` : gn.kapatan ? `Kapatan: ${esc(kisiAd(gn.kapatan))} · ${tarihYaz(gn.kapanis)}` : ''}</p>
      <button class="btn genis ${gn.acik ? 'kotu' : 'iyi'}" data-is="genelNobet" data-acik="${gn.acik ? '0' : '1'}">${gn.acik ? 'Genel nöbeti kapat' : 'Genel nöbeti aç'}</button>`
    : '<p class="soluk" style="margin:0">Genel nöbet programda henüz kurulmadı. Kurulunca buradan açılıp kapatılır.</p>'}</section>`

  const suren = D.ayar.nobetler.filter((n) => !n.bitirildi && nl < n.bit)
  h += `<section class="kart"><h2>Süren ve gelecek nöbetler</h2>${suren.length ? suren.map((n) => `
    <div class="plan" style="margin-bottom:8px"><div class="bas"><b>☾ ${esc(kisiAd(n.kisi))}</b><span class="kucuk soluk">${n.bas <= nl ? 'şu an nöbette' : 'başlamadı'}</span></div>
      <div class="kucuk">${tarihYaz(n.bas)} – ${tarihYaz(n.bit)} · ${n.projeler?.length ? n.projeler.map((pid) => esc(projeBul(pid)?.ad || 'proje')).join(', ') : 'bütün projeler'}</div>
      <div class="kucuk soluk">Yetkiler: ${(n.yetkiler || []).map((y) => esc((NOBET_YETKILERI.find((x) => x[0] === y) || [y, y])[1])).join('; ') || 'yalnızca canlı pano'}</div>
      ${n.not ? `<div class="kucuk">Not: ${esc(n.not)}</div>` : ''}
      <button class="btn kotu" data-is="nobetBitir" data-id="${esc(n.id)}">${n.bas <= nl ? 'Nöbeti bitir' : 'Nöbeti iptal et'}</button></div>`).join('') : '<div class="bos">Süren nöbet yok.</div>'}</section>`

  const adaylar = D.kisiler.filter((k) => k.aktif && !['yonetici1', 'yonetici2'].includes(k.programRol))
  const varsBas = yerelIso(new Date())
  const b = new Date(); if (b.getHours() >= 9) b.setDate(b.getDate() + 1); b.setHours(9, 0, 0, 0)
  h += `<section class="kart"><h2>Nöbet ata</h2>
    <label class="alan"><span>Nöbetçi</span><select data-taslak="nbKisi"><option value="">— seç —</option>${adaylar.map((k) => `<option value="${esc(k.id)}" ${taslak('nbKisi') === k.id ? 'selected' : ''}>${esc(k.ad)}</option>`).join('')}</select></label>
    <div class="iki"><label class="alan"><span>Başlangıç</span><input type="datetime-local" data-taslak="nbBas" value="${esc(taslak('nbBas', varsBas))}"></label>
    <label class="alan"><span>Bitiş</span><input type="datetime-local" data-taslak="nbBit" value="${esc(taslak('nbBit', yerelIso(b)))}"></label></div>
    <div class="alan"><span>Yetkiler</span>${NOBET_YETKILERI.map(([k, ad]) => `<label class="kutu"><input type="checkbox" data-degis="nbYetki" value="${k}" ${D.nbYetki.has(k) ? 'checked' : ''}> ${esc(ad)}</label>`).join('')}</div>
    <label class="alan"><span>Not (isteğe bağlı)</span><input type="text" maxlength="300" data-taslak="nbNot" value="${esc(taslak('nbNot'))}"></label>
    <p class="kucuk soluk">Webden atanan nöbet bütün projeler içindir. Projeye özel nöbet programdan atanır. Nöbetçiye ve #genel'e mesaj gider.</p>
    <button class="btn ana genis" data-is="nobetAta">Nöbet ata</button></section>`

  const biten = D.ayar.nobetler.filter((n) => n.bitirildi || nl >= n.bit).slice(0, 5)
  if (biten.length) h += `<section class="kart"><h2>Son nöbetler</h2>${biten.map((n) => `<p class="kucuk" style="margin:4px 0"><b>${esc(kisiAd(n.kisi))}</b> · ${tarihYaz(n.bas)} – ${tarihYaz(n.bitirildi && n.bitirildi < n.bit ? n.bitirildi : n.bit)}${n.olaylar?.length ? ` · ${n.olaylar.length} işlem` : ''}</p>`).join('')}</section>`
  return h
}

// ===== YÖNETİM: Teslim tarihleri (salt okunur) =====
function teslimEkrani() {
  const l = []
  for (const p of D.projeler) {
    if (Array.isArray(p.bolumler)) for (const b of p.bolumler) { if (b.durum !== 'teslim') l.push({ p, no: b.no, t: b.teslim || p.teslim || p.genelTeslim, hist: b.teslim ? b.hist : p.genelTeslim ? p.genelHist : [], genel: !b.teslim && !!p.genelTeslim }) }
    else l.push({ p, no: null, t: p.teslim || p.genelTeslim, hist: p.hist })
  }
  l.sort((a, b) => (tarihAl(a.t)?.d || 8.64e15) - (tarihAl(b.t)?.d || 8.64e15))
  const yetki = D.ben.tamYetki
  return `<section class="kart"><h2>Teslim tarihleri</h2>${l.length ? l.map((x) => {
    const k = `${x.p.id}|${x.no ?? ''}`
    const hist = Array.isArray(x.hist) ? x.hist : []
    return `<div style="padding:8px 0;border-bottom:1px solid var(--cizgi)">
      <div class="satir" style="justify-content:space-between">
        <span><b>${esc(projeBolum(x.p, x.no))}</b>${x.p.acil ? ' <span class="acil-yazi">ACİL</span>' : ''}${hist.length ? `<br><span class="kucuk soluk">teslim tarihi ${hist.length} kez revize edildi · önceki ${tarihYaz(hist[hist.length - 1])}</span>` : ''}</span>
        <span style="text-align:right">${tarihYaz(x.t)}<br><span class="kucuk">${kalanYaz(x.t)}</span></span></div>
      ${D.ttAcik === k ? `<label class="alan" style="margin:8px 0 0"><span>Yeni teslim tarihi${x.genel ? ' (genel tarih: bütün bölümler değişir)' : ''}</span><input type="datetime-local" data-taslak="tt:${esc(k)}" value="${esc(taslak('tt:' + k, String(x.t || '').slice(0, 16)))}"></label>
        <p class="kucuk soluk" style="margin:4px 0">Kaydedince Pipeline'daki teslim tarihi değişir, post prod sayfasında da bu tarih görünür. Eski tarih geçmişte saklanır.</p>
        <div class="iki"><button class="btn ana" data-is="ttKaydet" data-pid="${esc(x.p.id)}" data-no="${x.no ?? ''}" data-genel="${x.genel ? 1 : ''}">Kaydet</button><button class="btn" data-is="ttAc" data-k="">Vazgeç</button></div>`
      : yetki ? `<button class="btn" style="margin-top:6px" data-is="ttAc" data-k="${esc(k)}">Tarihi revize et</button>` : ''}</div>` }).join('') : '<div class="bos">Açık proje yok.</div>'}
    ${yetki ? '' : '<p class="kucuk soluk" style="margin:10px 0 0">Teslim tarihini revize etmek tam yetki ister.</p>'}</section>`
}

// ---- eylemler ----
async function islem(fn) {
  if (D.mesgul) return
  D.mesgul = true
  document.body.style.cursor = 'progress'
  try { await fn() } catch (e) { bildir(e.message, true) } finally { D.mesgul = false; document.body.style.cursor = '' }
}
const planRef = (el) => ({ p_pid: el.dataset.pid, p_no: el.dataset.no === '' ? null : Number(el.dataset.no), p_plan: el.dataset.plan })
// 17.12: planın önizlemesi (Pipeline'ın Supabase Storage "onizleme" alanına yüklediği küçük H.264 kopya; kısa süreli imzalı link)
const onizlemeVar = (v) => Array.isArray(v?.onizleme?.dosyalar) && v.onizleme.dosyalar.length > 0
const onizlemeDugme = (r) => onizlemeVar(r.veri) ? `<button class="onizle-btn" data-is="onizle" data-plan="${esc(r.id)}" title="${r.veri.onizleme.kaynak === 'plate' ? 'Ham görüntünün küçük kopyası' : r.veri.onizleme.kaynak === 'ae' ? 'After Effects önizlemesi (render değil)' : 'Render önizlemesi'}${r.veri.onizleme.acik ? ' · post prod da görüyor' : ' · post prod görmüyor'}">▶ Önizleme</button>` : ''
async function onizlemeAc(r) {
  const o = r.veri.onizleme
  const dosyalar = []
  // Aynı önizlemeye bir gün boyunca aynı link (tarayıcı önbelleğinden gelsin, her açılışta yeniden inmesin);
  // önizleme yeniden yüklenince (o.zaman değişir) anahtar değişir, yeni link alınır.
  let kayit = {}
  try { kayit = JSON.parse(al('wp-oniz-link') || '{}') } catch {}
  for (const k of Object.keys(kayit)) if (kayit[k].bitis < Date.now()) delete kayit[k]
  for (const f of o.dosyalar) {
    const anahtar = f.yol + '|' + (o.zaman || '')
    let url = kayit[anahtar]?.url
    if (!url) {
      const u = await sb.storage.from('onizleme').createSignedUrl(f.yol, 86400)
      if (u.error) throw new Error('Önizleme açılamadı: ' + u.error.message + ' (dosya silinmiş olabilir: önizlemeler bölüm teslim edildikten birkaç gün sonra kendiliğinden silinir)')
      url = u.data.signedUrl
      kayit[anahtar] = { url, bitis: Date.now() + 23 * 3600e3 }
    }
    dosyalar.push({ ...f, url })
  }
  sakla('wp-oniz-link', JSON.stringify(kayit))
  document.querySelectorAll('.oniz-perde').forEach((x) => x.remove())
  const k = document.createElement('div'); k.className = 'oniz-perde'
  const ad = (f, i) => f.ad || (dosyalar.length > 1 ? `Çıktı ${i + 1}` : '')
  const boyut = (f) => (f.boyut ? ` · ${(f.boyut / 1048576).toFixed(1)} MB` : '')
  k.innerHTML = `<div class="oniz-kutu"><div class="satir" style="justify-content:space-between;gap:8px"><b>${esc(kisaNo(r.veri.no))} · ${esc(r.veri.aciklama || '')}</b><span class="satir" style="gap:6px;flex:none"><button class="btn" data-k="tam">⛶ Tam ekran</button><button class="btn" data-k="kapat">Kapat</button></span></div>
    ${dosyalar.length > 1 ? `<div class="bolum-dugmeler">${dosyalar.map((f, i) => `<button class="sekme" aria-selected="${i === 0}" data-i="${i}">${esc(ad(f, i))}</button>`).join('')}</div>` : ''}
    <video controls playsinline autoplay preload="auto" src="${esc(dosyalar[0].url)}"></video>
    <p class="kucuk soluk" style="margin:0"><span class="oniz-bilgi">${esc(ad(dosyalar[0], 0))}${boyut(dosyalar[0])}</span> · ${o.kaynak === 'plate' ? 'ham görüntünün küçük kopyası' : o.kaynak === 'ae' ? 'After Effects önizlemesi, render değil' : 'render önizlemesi'} · ${o.acik ? 'post prod da görüyor' : 'post prod görmüyor'}${o.zaman ? ' · ' + tarihYaz(o.zaman) : ''}. Küçük, sıkıştırılmış kopya; teslim dosyası değildir.</p></div>`
  document.body.appendChild(k)
  const kapat = () => { k.querySelector('video')?.pause(); k.remove(); document.removeEventListener('keydown', esc_) }
  const esc_ = (e) => { if (e.key === 'Escape') kapat() }
  document.addEventListener('keydown', esc_)
  k.onclick = (e) => {
    if (e.target === k || e.target.dataset.k === 'kapat') return kapat()
    if (e.target.dataset.k === 'tam') {
      const v = k.querySelector('video')
      if (v.requestFullscreen) v.requestFullscreen().catch(() => v.webkitEnterFullscreen?.())
      else if (v.webkitRequestFullscreen) v.webkitRequestFullscreen()
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen() // iPhone Safari
      return
    }
    const i = e.target.dataset.i
    if (i != null) {
      const v = k.querySelector('video'); v.src = dosyalar[+i].url; v.play().catch(() => {})
      k.querySelectorAll('[data-i]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.i === i)))
      k.querySelector('.oniz-bilgi').textContent = ad(dosyalar[+i], +i) + boyut(dosyalar[+i])
    }
  }
}
const kilitAcik = () => D.kilitBitis > Date.now()
async function planDegistir(el, degisiklik, yazi) {
  if (!kilitAcik() || !D.satirAcik.has(el.dataset.plan)) { ciz(true); throw new Error('Önce en üstteki kilidi aç, sonra satırdaki “Bu planı değiştireceğim” kutusunu işaretle.') }
  D.satirAcik.delete(el.dataset.plan)
  const r = await rpc('web_plan_degistir', { ...planRef(el), p_degisiklik: degisiklik })
  if (r?.degisen !== false) kaydedildi(yazi)
  await islerYukle()
  ciz(true)
}

// 22.12 (Aytaç): post prod'un revizeleri notlarıyla (postprod_iz; yalnızca yönetim okur). Plan satırında "Post prod revizeleri" düğmesi.
D.revler = {}
function revizeListesi(r) {
  if (!D.ben?.yonetim) return ''
  const x = D.revler[r.id]
  const dug = `<button class="btn kucuk" data-is="revizeler" data-plan="${esc(r.id)}">${x ? 'Post prod revizelerini gizle' : 'Post prod revizeleri'}</button>`
  if (!x) return `<div>${dug}</div>`
  if (x === 'yukleniyor') return `<div>${dug} <span class="kucuk soluk">yükleniyor…</span></div>`
  if (x.hata) return `<div>${dug} <span class="kucuk soluk">Okunamadı: ${esc(x.hata)}</span></div>`
  let n = 0
  const satir = x.map((z) => z.tur === 'revize-geri-al' ? `<div class="kucuk soluk">${tarihYaz(z.zaman)} · ${esc(z.kim || '')} · revize geri alındı</div>`
    : `<div class="not-kutu"><b>Revize ${++n}</b> <span class="kucuk soluk">${tarihYaz(z.zaman)} · ${esc(z.kim || '')} · ${z.kaynak === 'sheet' ? "sheet'ten" : 'post prod sayfasından'}${z.veri?.cizim ? ' · kareye çizimli' : ''}</span><div>${z.yeni ? esc(z.yeni) : '<span class="soluk">Not yazılmamış.</span>'}</div></div>`).reverse().join('')
  return `<div>${dug}</div>${satir || '<div class="kucuk soluk">Post prod bu plan için revize istemedi.</div>'}`
}
const ISLER = {
  revizeler: async (el) => {
    const id = el.dataset.plan
    if (D.revler[id]) { delete D.revler[id]; return ciz(true) }
    D.revler[id] = 'yukleniyor'; ciz(true)
    const q = await sb.from('postprod_iz').select('tur,zaman,kim,kaynak,yeni,veri').eq('plan_id', id).in('tur', ['revize', 'revize-geri-al']).order('zaman')
    D.revler[id] = q.error ? { hata: q.error.message } : q.data || []
    ciz(true)
  },
  yeniBolumAc: () => { D.sekme = 'isler'; sakla('wp-sekme', 'isler'); D.isB = D.ppB || D.isB; D.planlar = null; ISLER.yeniForm({ dataset: { k: 'bolum' } }); window.scrollTo(0, 0); islerYukle().then(() => ciz(true)).catch(() => {}) },
  gorevProje: (el) => { D.gorevP = el.dataset.k; sakla('wp-gorev-proje', D.gorevP); ciz(true) },
  // 17.12: web'den teslim tarihi revize (Pipeline'daki teslimRevize ile aynı kayıt: eskisi hist'e)
  ttAc: (el) => { D.ttAcik = el.dataset.k || null; for (const k of Object.keys(D.taslak)) if (k.startsWith('tt:')) delete D.taslak[k]; ciz(true) },
  ttKaydet: (el) => islem(async () => {
    const pid = el.dataset.pid, no = el.dataset.no === '' ? null : Number(el.dataset.no), genel = !!el.dataset.genel
    const k = `${pid}|${el.dataset.no}`
    const yeniT = String($('[data-taslak="tt:' + k + '"]')?.value || taslak('tt:' + k) || '').slice(0, 16)
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(yeniT)) throw new Error('Tarih ve saati gir.')
    const { data, error } = await sb.from('projeler').select('veri').eq('id', pid).single()
    if (error || !data) throw new Error('Proje okunamadı: ' + (error?.message || 'yok'))
    const v = data.veri
    let yeni
    if (genel) { if (v.genelTeslim === yeniT) throw new Error('Tarih zaten bu.'); yeni = { ...v, genelTeslim: yeniT, genelHist: [...(v.genelHist || []), ...(v.genelTeslim ? [v.genelTeslim] : [])] } }
    else if (no != null) {
      const b = (v.bolumler || []).find((x) => x.no === no)
      if (!b) throw new Error('Bölüm bulunamadı.')
      if (b.teslim === yeniT) throw new Error('Tarih zaten bu.')
      yeni = { ...v, bolumler: v.bolumler.map((x) => (x.no === no ? { ...x, teslim: yeniT, hist: [...(x.hist || []), ...(x.teslim ? [x.teslim] : [])] } : x)) }
    } else { if (v.teslim === yeniT) throw new Error('Tarih zaten bu.'); yeni = { ...v, teslim: yeniT, hist: [...(v.hist || []), ...(v.teslim ? [v.teslim] : [])] } }
    if (!confirm(`${projeBolum(v, no)} teslim tarihi ${tarihYaz(yeniT)} olsun mu? Post prod sayfasında da bu tarih görünür.`)) return
    const u = await sb.from('projeler').update({ veri: yeni, guncelleme: new Date().toISOString() }).eq('id', pid).select('id')
    if (u.error || !u.data?.length) throw new Error('Kaydedilemedi: ' + (u.error?.message || 'yetki yok'))
    D.ttAcik = null; delete D.taslak['tt:' + k]
    kaydedildi(`${projeBolum(v, no)} teslim tarihi ${tarihYaz(yeniT)} oldu`)
    await ortakYukle(); ciz(true)
  }),
  // 25.11: web'den yeni proje / bölüm
  yeniForm: (el) => { D.form = el.dataset.k || null; for (const k of Object.keys(D.taslak)) if (/^(yp|yb)/.test(k)) delete D.taslak[k]; ciz(true) },
  bolumAc: (el) => islem(async () => {
    const pid = el.dataset.pid, no = Number(el.dataset.no)
    const teslim = $('[data-taslak="ybTeslim"]')?.value || taslak('ybTeslim')
    if (!teslim) throw new Error('Teslim tarihini gir.')
    const { data, error } = await sb.from('projeler').select('veri').eq('id', pid).single()
    if (error || !data) throw new Error('Proje okunamadı: ' + (error?.message || 'yok'))
    const veri = data.veri
    const bolumler = Array.isArray(veri.bolumler) ? veri.bolumler : []
    if (bolumler.some((b) => b.no === no)) throw new Error(`${bolumKisa(no)} zaten var (başka biri az önce açmış olabilir). Sayfa yenilendi.`)
    const haftalik = veri.tur === 'dizi' && (taslak('ybHaftalik', !veri.haftalik) === true)
    const yeni = { ...veri, bolumler: [...bolumler, { no, teslim: teslim.slice(0, 16), hist: [], durum: 'aktif', webKurulum: true }].sort((a, b) => a.no - b.no), ...(haftalik ? { haftalik: teslim.slice(0, 16) } : {}) }
    const u = await sb.from('projeler').update({ veri: yeni, guncelleme: new Date().toISOString() }).eq('id', pid).select('id')
    if (u.error || !u.data?.length) throw new Error('Kaydedilemedi: ' + (u.error?.message || 'yetki yok'))
    kaydedildi(`${projeBolum(veri, no)} açıldı · klasörler ve sheet Pipeline'da kurulacak`)
    D.form = null; D.isB = String(no); sakla('wp-is-bolum', D.isB)
    await ortakYukle(); await islerYukle(); ciz(true)
  }),
  projeAc: () => islem(async () => {
    const ad = String(taslak('ypAd')).trim()
    const tur = taslak('ypTur', 'dizi')
    const no = Number(taslak('ypNo', String(Math.max(0, ...D.tumProjeNo) + 1)))
    const teslim = String(taslak('ypTeslim') || '').slice(0, 16) || null
    if (!ad || !asciiBuyuk(ad)) throw new Error('Proje adını yaz.')
    if (!(no > 0)) throw new Error('Proje numarası gir.')
    if (D.tumProjeNo.includes(no) && !confirm(`${no} numaralı başka bir proje var. Yine de bu numarayla açılsın mı?`)) return
    const versiyonlar = String(taslak('ypVersiyon')).split(/[,;]+/).map((v) => v.trim()).filter(Boolean)
    if (tur === 'reklam' && !versiyonlar.length) throw new Error('En az bir versiyon adı yaz (örn. OKUL, MARKET).')
    const id = crypto.randomUUID()
    const p = { id, ad, musteri: String(taslak('ypMusteri')).trim(), tur, no, klasor: `${String(no).padStart(2, '0')}-${asciiBuyuk(ad)}`, acil: false, olusturma: new Date().toISOString(), olusturan: D.ben.id, hist: [], genelHist: [], netflix: taslak('ypNetflix', tur === 'platform') === true, webKurulum: true, sheetAyar: { dosyadanYaz: true, ...(taslak('ypSheet', true) === true ? { otomatik: true } : {}) } }
    if (BOLUMLU(tur)) {
      p.bolumler = [{ no: Number(taslak('ypBolum', '1')) || 1, teslim: tur === 'platform' ? teslim : teslim, hist: [], durum: 'aktif', webKurulum: true }]
      if (tur === 'dizi' && taslak('ypHaftalik', true) === true && teslim) p.haftalik = teslim
      if (tur === 'platform') p.teslimModu = 'bolum'
    } else {
      p.teslim = teslim
      if (tur === 'reklam') p.versiyonlar = versiyonlar
    }
    const r = await sb.from('projeler').insert({ id, veri: p, guncelleme: new Date().toISOString() })
    if (r.error) throw new Error('Kaydedilemedi: ' + r.error.message)
    kaydedildi(`${ad} açıldı · klasörler ve sheet Pipeline'da kurulacak`)
    D.form = null; D.isP = id; D.isB = null; sakla('wp-is-proje', id)
    await ortakYukle(); await islerYukle(); ciz(true)
  }),
  googleGiris: () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } }),
  cikis: async () => { await sb.auth.signOut(); location.reload() },
  pushAc: () => pushAc().catch((e) => { D.push = { durum: 'hata', hata: e.message }; ciz(true); bildir('Bildirimler açılamadı: ' + e.message, true) }),
  pushKapat: () => pushKapat(),
  pushDene: async () => { const r = await sb.rpc('push_dene'); if (r.error) return bildir(hataYazi(r.error.message), true); bildir(r.data ? 'Deneme bildirimi gönderildi; birkaç saniye içinde gelmeli.' : 'Bu hesapta kayıtlı telefon yok; Bildirimleri aç.', !r.data) },
  tema: () => {
    const sira = ['', 'light', 'dark']
    const yeni = sira[(sira.indexOf(al('wp-tema') || '') + 1) % 3]
    sakla('wp-tema', yeni)
    temaUygula()
    bildir(TEMA_YAZI[yeni])
    ciz(true)
  },
  onizle: (el) => islem(async () => {
    const r = [...(D.planlar || []), ...(D.ppPlanlar || [])].find((x) => x.id === el.dataset.plan)
    if (!r) throw new Error('Plan bulunamadı; sayfa yenilendi.')
    await onizlemeAc(r)
  }),
  kilit: () => {
    if (kilitAcik()) { D.kilitBitis = 0; D.satirAcik.clear(); bildir('🔒 Kilitlendi') }
    else { D.kilitBitis = Date.now() + 10 * 60e3; bildir('🔓 Değişiklik 10 dakika açık') }
    ciz(true)
  },
  sekme: async (el) => {
    D.kilitBitis = 0; D.satirAcik.clear()
    D.sekme = el.dataset.k
    sakla('wp-sekme', D.sekme)
    ciz(true)
    await tazele()
  },
  gelis: (el) => islem(async () => {
    // seçili düğmeye yeniden basınca seçim geri alınır
    const simdiki = D.ben.gelis && D.ben.gelis.tarih === istanbulGunu() ? D.ben.gelis.durum : null
    const geriAl = simdiki === el.dataset.d || (el.dataset.d === 'gelemiyor' && simdiki === 'gelemiyorum')
    const g = await rpc('web_gelis', { p_durum: geriAl ? 'geri' : el.dataset.d, p_not: geriAl ? null : taslak('gelisNot') || null })
    D.ben.gelis = g
    kaydedildi(geriAl ? 'Bugün için seçimin geri alındı' : el.dataset.d === 'geliyor' ? 'Bugün geliyorum kaydedildi' : 'Bugün gelemiyorum kaydedildi')
    ciz(true)
  }),
  isiAl: (el) => islem(async () => {
    const r = await rpc('web_isi_al', planRef(el))
    kaydedildi(`${kisaNo(r?.no)} planı sana atandı`)
    await benimYukle()
    ciz(true)
  }),
  isSuz: (el) => { D.isSuz = el.dataset.k; ciz(true) },
  planAcil: (el) => islem(() => planDegistir(el, { acil: el.dataset.acil === '1' }, el.dataset.acil === '1' ? 'Plan acil yapıldı' : 'Plan acilden çıkarıldı')),
  revizeNot: (el) => islem(async () => {
    await planDegistir(el, { revizeNot: taslak('rn:' + el.dataset.plan, '') }, 'Revize notu kaydedildi')
    delete D.taslak['rn:' + el.dataset.plan]
  }),
  ppCevap: (el) => islem(async () => {
    const tur = el.dataset.tur
    const metin = (taslak('ko:' + el.dataset.id) || '').trim()
    if (tur === 'karsi' && !metin) throw new Error('Karşı öneriyi kutuya yaz.')
    if (tur === 'red' && !confirm('Bu isteği reddetmek istiyor musun?')) return
    await rpc('web_pp_cevap', { p_istek: Number(el.dataset.id), p_tur: tur, p_metin: metin || null })
    delete D.taslak['ko:' + el.dataset.id]
    kaydedildi(tur === 'kabul' ? 'İstek kabul edildi' : tur === 'karsi' ? 'Karşı öneri gönderildi' : 'İstek reddedildi')
    await ortakYukle(); await ppYukle(); ciz(true)
  }),
  // 17.12: post prod sayfasından bizim yanlışlıkla girdiğimiz istek (ör. teslim tarihi): silinmez, "kapandi" olur; iki sayfadan da kalkar
  ppKaldir: (el) => islem(async () => {
    const i = (D.ppIstek || []).find((x) => String(x.id) === el.dataset.id)
    if (!i) throw new Error('İstek bulunamadı; sayfa yenilendi.')
    if (!confirm(`Bu istek kaldırılsın mı?\n${projeBolum(projeBul(i.proje_id), i.bolum_no)} · ${ppIstekYazi(i)}\n\nİstek kapanır; post prod sayfasında ve burada artık görünmez. Hiçbir tarih ya da plan değişmez. Kayıt izinde kalır.`)) return
    const u = await sb.from('musteri_istekleri').update({ durum: 'kapandi', islendi: new Date().toISOString(), cevap: { ...(i.cevap || {}), not: 'Animasal kaldırdı (yanlış girildi)', kaldiran: D.ben.ad || '' } }).eq('id', i.id).eq('durum', el.dataset.durum).select('id')
    if (u.error) throw new Error('Kaldırılamadı: ' + u.error.message)
    if (!u.data?.length) throw new Error('Bu isteğe az önce başka biri cevap verdi. Bir şey değişmedi.')
    kaydedildi('İstek kaldırıldı')
    await ortakYukle(); await ppYukle(); ciz(true)
  }),
  ppAc: (el) => islem(async () => {
    D.ppSohbet = el.dataset.pid
    D.ppHedef = { bolum: el.dataset.no === '' ? null : Number(el.dataset.no), plan: el.dataset.plan || null }
    await ppYukle(); ciz(true)
    const s = $('#sohbet'); if (s) s.scrollTop = s.scrollHeight
  }),
  bolumSec: (el) => {
    if (el.dataset.yer === 'pp') DEGISIM.ppPlanBolum({ value: el.dataset.k })
    else DEGISIM.isBolum({ value: el.dataset.k })
  },
  // Post prod listesinden aynı proje / bölümün düzenleme listesine (kilitli açılır)
  planDuzenle: () => islem(async () => {
    D.sekme = 'isler'; sakla('wp-sekme', 'isler'); D.isB = D.ppB; sakla('wp-is-bolum', D.isB); D.planlar = null; D.form = null
    D.kilitBitis = 0; D.satirAcik.clear()
    ciz(true); await islerYukle(); ciz(true); window.scrollTo(0, 0)
  }),
  ppSuz: (el) => { D.ppSuz = el.dataset.k; sakla('wp-pp-suz', D.ppSuz); ciz(true) },
  ppKapat: () => islem(async () => { D.ppSohbet = null; D.ppHedef = null; await ppYukle(); ciz(true) }),
  ppGonder: () => islem(async () => {
    const pid = D.ppSohbet
    const metin = (taslak('pp:' + pid) || '').trim()
    if (!metin) throw new Error('Mesaj boş.')
    await rpc('web_pp_mesaj', { p_pid: pid, p_metin: metin, p_bolum: D.ppHedef?.bolum ?? null, p_plan: D.ppHedef?.plan || null })
    delete D.taslak['pp:' + pid]
    kaydedildi("Post prod'a gönderildi")
    await ortakYukle(); await ppYukle(); ciz(true)
    const s = $('#sohbet'); if (s) s.scrollTop = s.scrollHeight
  }),
  ppOkundu: (el) => islem(async () => {
    await rpc('web_pp_mesaj', { p_pid: el.dataset.pid, p_metin: null })
    kaydedildi('Okundu')
    await ortakYukle(); await ppYukle(); ciz(true)
  }),
  mesajGonder: () => islem(async () => {
    const k = D.kanal
    const metin = (taslak('m:' + k) || '').trim()
    if (!metin) throw new Error('Mesaj boş.')
    await rpc('web_mesaj', { p_kanal: k, p_metin: metin, p_yonetim: taslak('myon') === true })
    delete D.taslak['m:' + k]
    kaydedildi('Mesaj gönderildi')
    await mesajYukle(); ciz(true)
    const s = $('#kanalMesajlar'); if (s) s.scrollTop = s.scrollHeight
  }),
  genelNobet: (el) => islem(async () => {
    const acik = el.dataset.acik === '1'
    if (!confirm(acik ? 'Genel nöbet açılsın mı?' : 'Genel nöbet kapatılsın mı?')) return
    await rpc('web_genel_nobet', { p_acik: acik })
    kaydedildi(acik ? 'Genel nöbet açıldı' : 'Genel nöbet kapatıldı')
    await ortakYukle(); ciz(true)
  }),
  nobetBitir: (el) => islem(async () => {
    if (!confirm('Nöbet bitirilsin mi?')) return
    await rpc('web_nobet_bitir', { p_id: el.dataset.id })
    kaydedildi('Nöbet bitirildi')
    await ortakYukle(); ciz(true)
  }),
  nobetAta: () => islem(async () => {
    const kisi = taslak('nbKisi')
    if (!kisi) throw new Error('Nöbetçiyi seç.')
    const bas = $('[data-taslak="nbBas"]')?.value || ''
    const bit = $('[data-taslak="nbBit"]')?.value || ''
    if (!bas || !bit) throw new Error('Başlangıç ve bitişi seç.')
    await rpc('web_nobet_ata', { p_kisi: kisi, p_bas: bas.slice(0, 16), p_bit: bit.slice(0, 16), p_yetkiler: [...D.nbYetki], p_not: taslak('nbNot') || null })
    kaydedildi(`${kisiAd(kisi)} nöbetçi yapıldı`)
    for (const k of ['nbKisi', 'nbNot', 'nbBas', 'nbBit']) delete D.taslak[k]
    await ortakYukle(); ciz(true)
  })
}

const DEGISIM = {
  ustProje: async (el) => {
    if (el.value === '__yeni') { D.sekme = 'isler'; sakla('wp-sekme', 'isler'); ISLER.yeniForm({ dataset: { k: 'proje' } }); return }
    if (D.sekme !== 'pp' && D.sekme !== 'benim') { D.sekme = 'isler'; sakla('wp-sekme', 'isler') }
    D.isP = el.value; D.gorevP = el.value; D.isB = null; D.ppB = null; D.planlar = null; D.ppPlanlar = null; D.form = null
    sakla('wp-is-proje', D.isP); ciz(true)
    await islem(async () => { if (D.sekme === 'isler') await islerYukle(); else if (D.sekme === 'pp') await ppYukle(); sakla('wp-is-bolum', D.isB); ciz(true) })
  },
  isProje: async (el) => { D.isP = el.value; D.isB = null; sakla('wp-is-proje', D.isP); D.planlar = null; ciz(true); await islem(async () => { await islerYukle(); sakla('wp-is-bolum', D.isB); ciz(true) }) },
  satirOnay: (el) => { if (el.checked) D.satirAcik.add(el.dataset.plan); else D.satirAcik.delete(el.dataset.plan); ciz(true) },
  isBolum: async (el) => { D.isB = el.value; sakla('wp-is-bolum', D.isB); D.planlar = null; ciz(true); await islem(async () => { await islerYukle(); ciz(true) }) },
  planDurum: (el) => islem(async () => {
    const d = el.value
    if (d === 'revize' && !confirm('Plan revizeye dönsün mü? Revize sayısı artar ve sorumluya haber gider.')) { ciz(true); return }
    await planDegistir(el, { durum: d }, 'Durum: ' + DURUM_YAZI[d])
  }),
  planSorumlu: (el) => islem(async () => {
    if (!el.value) return
    const r = D.planlar?.find((x) => x.id === el.dataset.plan)
    if (r?.veri.durum === 'calisiliyor' && !confirm(`Bu planda şu an ${kisiAd(r.veri.sorumlular?.[0])} çalışıyor olabilir. Yine de ${kisiAd(el.value)} kişisine verilsin mi?`)) { ciz(true); return }
    await planDegistir(el, { sorumlu: el.value }, `Plan ${kisiAd(el.value)} kişisine verildi`)
  }),
  ppPlanProje: async (el) => { D.isP = el.value; D.ppB = null; sakla('wp-pp-proje', D.isP); D.ppPlanlar = null; ciz(true); await islem(async () => { await ppPlanYukle(); sakla('wp-pp-bolum', D.ppB); ciz(true) }) },
  ppPlanBolum: async (el) => { D.ppB = el.value; sakla('wp-pp-bolum', D.ppB); D.ppPlanlar = null; ciz(true); await islem(async () => { await ppPlanYukle(); ciz(true) }) },
  ppProje: (el) => { if (el.value) ISLER.ppAc({ dataset: { pid: el.value, no: '', plan: '' } }) },
  kanal: (el) => islem(async () => { D.kanal = el.value; sakla('wp-kanal', D.kanal); D.kanalMesaj = null; ciz(true); await mesajYukle(); ciz(true); const s = $('#kanalMesajlar'); if (s) s.scrollTop = s.scrollHeight }),
  nbYetki: (el) => { if (el.checked) D.nbYetki.add(el.value); else D.nbYetki.delete(el.value) },
  yeniciz: () => ciz(true)
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-is]')
  if (!el || el.disabled) return
  const f = ISLER[el.dataset.is]
  if (f && el.closest('summary')) e.preventDefault() // plan satırının başlığındaki düğme satırı açıp kapamasın
  if (f) f(el)
})
document.addEventListener('change', (e) => {
  const el = e.target
  if (el.dataset?.taslak) D.taslak[el.dataset.taslak] = el.type === 'checkbox' ? el.checked : el.value
  const f = el.dataset?.degis && DEGISIM[el.dataset.degis]
  if (f) f(el)
})
// Telefonda sayfa büyütülünce sabit "Normal görünüm" düğmesi çıkar; basınca büyütme sıfırlanır
// (görünüm ayarı kısa süre en fazla 1 kata kilitlenip geri bırakılır; iPhone ve Android'de büyütmeyi sıfırlar)
;(() => {
  const vv = window.visualViewport
  if (!vv) return
  const d = document.createElement('button')
  d.id = 'normalGorunum'
  d.type = 'button'
  d.textContent = '⤢ Normal görünüm'
  document.body.appendChild(d)
  const bak = () => d.classList.toggle('gorunur', vv.scale > 1.05)
  vv.addEventListener('resize', bak)
  vv.addEventListener('scroll', bak)
  d.addEventListener('click', () => {
    const m = document.querySelector('meta[name="viewport"]')
    if (!m) return
    const eski = m.getAttribute('content')
    m.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover')
    setTimeout(() => { m.setAttribute('content', eski); window.scrollTo(0, window.scrollY); bak() }, 350)
  })
})()
// açılan plan satırları yenilemede açık kalsın ('toggle' kabarmaz, yakalama aşamasında dinlenir)
document.addEventListener('toggle', (e) => {
  const k = e.target?.dataset?.ac
  if (!k) return
  if (e.target.open) D.acik.add(k); else D.acik.delete(k)
}, true)
document.addEventListener('input', (e) => {
  const el = e.target
  if (el.dataset?.taslak && el.type !== 'checkbox') D.taslak[el.dataset.taslak] = el.value
})
// Enter ile gönder (çok satırlı kutularda Ctrl+Enter)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return
  const k = e.target.dataset?.taslak || ''
  const cok = e.target.tagName === 'TEXTAREA'
  if (cok && !(e.ctrlKey || e.metaKey)) return
  if (k.startsWith('m:')) { e.preventDefault(); ISLER.mesajGonder() }
  else if (k.startsWith('pp:')) { e.preventDefault(); ISLER.ppGonder() }
})

setInterval(() => { if (D.kilitBitis && !kilitAcik()) { D.kilitBitis = 0; D.satirAcik.clear(); if (D.sekme === 'isler') { bildir('🔒 Süre doldu, kilitlendi'); ciz(true) } } }, 15e3)
basla().catch((e) => girisEkrani('Açılamadı: ' + e.message))
