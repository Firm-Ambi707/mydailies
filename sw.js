/* Dailies service worker: instant repeat loads and offline use.
   Safe to delete at any time. The app works without it. */
const SHELL = 'dl-shell-v1', IMG = 'dl-img-v1', API = 'dl-api-v1', ASSET = 'dl-asset-v1';
const KEEP = [SHELL, IMG, API, ASSET];
const HOME = new URL('./', self.registration.scope).href;
const APIHOST = 'dailies-api.rehan08087.workers.dev';

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    try { const r = await fetch(HOME, { cache: 'reload' }); if (r.ok) await (await caches.open(SHELL)).put(HOME, r); } catch (_) { /* offline: fine */ }
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('dl-') && !KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function trim(name, max) {
  if (Math.random() > 0.06) return;
  const c = await caches.open(name), ks = await c.keys();
  for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]);
}

async function differs(a, b) {
  const ea = a.headers.get('etag'), eb = b.headers.get('etag');
  if (ea && eb) return ea !== eb;
  const [x, y] = await Promise.all([a.clone().arrayBuffer(), b.clone().arrayBuffer()]);
  return x.byteLength !== y.byteLength;
}

let NEWER = false;
async function tell() {
  NEWER = true;
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ t: 'upd' });
}
self.addEventListener('message', e => { if (e.data && e.data.t === 'hi' && NEWER && e.source) e.source.postMessage({ t: 'upd' }); });

/* The page: show the saved copy at once, check for a newer one in the background. */
function page(e) {
  const job = (async () => {
    const c = await caches.open(SHELL), old = await c.match(HOME), twin = old ? old.clone() : null;
    const fresh = fetch(HOME, { cache: 'no-cache' }).then(async res => {
      if (!res.ok) return null;
      const changed = twin ? await differs(twin, res.clone()) : false;
      await c.put(HOME, res.clone());
      if (changed) { await new Promise(r => setTimeout(r, 1500)); await tell(); }
      return res;
    }).catch(() => null);
    e.waitUntil(fresh);
    if (old) return old;
    const res = await fresh;
    return res || new Response('<!doctype html><meta name=viewport content="width=device-width"><body style="font:16px system-ui;background:#111;color:#eee;padding:40px"><h2>You are offline</h2><p>Dailies has not been saved on this device yet. Connect once and open it again.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  })();
  return job;
}

async function swr(name, r) {
  const c = await caches.open(name), hit = await c.match(r);
  const net = fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || Response.error();
}

/* Posters: keep them. CORS fetch where possible, because opaque copies are expensive to store. */
async function cacheFirst(name, r, max) {
  const c = await caches.open(name), hit = await c.match(r.url);
  if (hit) return hit;
  try {
    let res;
    try { res = await fetch(new Request(r.url, { mode: 'cors', credentials: 'omit' })); } catch (_) { res = null; }
    if (res && res.ok) { await c.put(r.url, res.clone()); trim(name, max); return res; }
    return await fetch(r);
  } catch (_) { return Response.error(); }
}

/* TMDB data: always try the network, fall back to the last copy when it is slow or offline. */
async function netFirst(name, r, max) {
  const c = await caches.open(name);
  const net = fetch(r).then(res => { if (res.ok) { c.put(r.url, res.clone()); trim(name, max); } return res; });
  try {
    const hit = await c.match(r.url);
    if (!hit) return await net;
    return await Promise.race([net, new Promise((_, rej) => setTimeout(rej, 7000))]);
  } catch (_) {
    const hit = await c.match(r.url);
    if (hit) return hit;
    return net.catch(() => Response.error());
  }
}

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.headers.has('range')) return;
  const u = new URL(r.url);
  if (r.mode === 'navigate') { if (u.origin === location.origin) e.respondWith(page(e)); return; }
  if (u.origin === location.origin) { if (u.pathname.endsWith('/sw.js')) return; e.respondWith(swr(ASSET, r)); return; }
  if (u.hostname === APIHOST) { e.respondWith(u.pathname.startsWith('/img/') ? cacheFirst(IMG, r, 900) : netFirst(API, r, 500)); return; }
  if (r.destination === 'image' && /(^|\.)tmdb\.org$/.test(u.hostname)) e.respondWith(cacheFirst(IMG, r, 900));
});
