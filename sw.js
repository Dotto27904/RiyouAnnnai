/* 図書館利用案内: オフライン保存と画像の自動更新 */
const CACHE_PREFIX = 'library-guide-assets-';
const META_CACHE = 'library-guide-metadata';
const META_KEY = new URL('./__active_cache__', self.registration.scope).href;
// 1.jpg は現行HTMLから参照されないため対象外。必要になったら追加する。
const FILES = ['index.html', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg', '7.jpg'];
const URLS = FILES.map(file => new URL(file, self.registration.scope).href);
const URL_SET = new Set(URLS);
let updating = null;

async function activeName() {
  const meta = await caches.open(META_CACHE);
  const entry = await meta.match(META_KEY);
  return entry ? await entry.text() : null;
}
async function setActive(name) {
  const meta = await caches.open(META_CACHE);
  await meta.put(META_KEY, new Response(name));
}
async function getNetwork(url) {
  const response = await fetch(new Request(url, {cache: 'no-store'}));
  if (!response.ok || response.type === 'opaque') throw new Error('取得失敗: ' + url);
  return response;
}
async function sameContent(a, b) {
  if (!a || !b) return false;
  const [ab, bb] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  if (ab.byteLength !== bb.byteLength) return false;
  const x = new Uint8Array(ab), y = new Uint8Array(bb);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
async function notify(type, detail) {
  const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
  for (const client of clients) client.postMessage({type, detail});
}
async function refresh() {
  if (updating) return updating;
  updating = (async () => {
    const previous = await activeName();
    const oldCache = previous ? await caches.open(previous) : null;
    const candidate = CACHE_PREFIX + Date.now() + '-' + Math.random().toString(36).slice(2);
    const nextCache = await caches.open(candidate);
    let changed = !previous;
    try {
      // 必須ファイルを全取得。1つでも失敗したら旧版を残す。
      for (const url of URLS) {
        const response = await getNetwork(url);
        if (!changed && oldCache) {
          const old = await oldCache.match(url);
          if (!await sameContent(response.clone(), old)) changed = true;
        }
        await nextCache.put(url, response);
      }
      if (!changed) {
        await caches.delete(candidate);
        await notify('OFFLINE_READY', '変更なし');
        return;
      }
      // 全ファイル保存成功後にポインタを切り替える。
      await setActive(candidate);
      await notify('OFFLINE_READY', previous ? '更新完了（次の表示・再読み込みで反映）' : '初回保存完了');
      // 古いキャッシュは切替成功後のみ削除。
      const names = await caches.keys();
      await Promise.all(names.filter(n => n.startsWith(CACHE_PREFIX) && n !== candidate).map(n => caches.delete(n)));
    } catch (error) {
      await caches.delete(candidate);
      await notify('OFFLINE_ERROR', String(error));
      throw error;
    }
  })();
  try { return await updating; } finally { updating = null; }
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    if (!await activeName()) await refresh();
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'CHECK_UPDATES') {
    event.waitUntil(refresh().catch(() => {}));
  }
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const target = (event.request.mode === 'navigate' &&
    (url.pathname === new URL('index.html', self.registration.scope).pathname ||
     url.pathname === new URL('./', self.registration.scope).pathname))
    ? new URL('index.html', self.registration.scope).href : url.href;
  if (!URL_SET.has(target)) return;
  event.respondWith((async () => {
    const name = await activeName();
    if (name) {
      const cached = await (await caches.open(name)).match(target);
      if (cached) return cached;
    }
    // 初回保存未完了ならオンライン取得を試す。
    return fetch(event.request);
  })());
});
