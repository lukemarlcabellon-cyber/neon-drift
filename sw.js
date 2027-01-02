const CACHE_NAME = "neondrift-v13";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./game.js",
  "./map.js",
  "./gfx.js",
  "./effects.js",
  "./lights.js",
  "./glow.js",
  "./cockpit.js",
  "./controls.js",
  "./mobile.js",
  "./car-visuals.js",
  "./carmodel.js",
  "./sound.js",
  "./vehicles.js",
  "./sim.js",
  "./garage.js",
  "./hills.js",
  "./district.js",
  "./physics/car.js",
  "./physics/engine.js",
  "./physics/gearbox.js",
  "./physics/forces.js",
  "./physics/steering.js",
  "./physics/airtime.js",
  "./physics/collision.js",
  "./vendor/three.module.min.js",
  "./vendor/addons/GLTFLoader.js",
  "./vendor/addons/BufferGeometryUtils.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isHeavyAsset = url.pathname.includes("/models/") || url.pathname.includes("/sounds/") || url.pathname.includes("/vendor/");
  if (isHeavyAsset) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || (req.mode === "navigate" ? caches.match("./index.html") : Response.error())))
  );
});
