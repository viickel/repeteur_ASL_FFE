// Service Worker – ASL-FFE Répéteur
// ─────────────────────────────────────────────────────────────────────────────
// À CHAQUE PUBLICATION : incrémenter VERSION. Le nouveau worker s'installe,
// attend la confirmation de l'utilisateur (bandeau « Nouvelle version
// disponible »), puis supprime les anciens caches à l'activation.
// ─────────────────────────────────────────────────────────────────────────────
const VERSION    = '2026.12.1';
const CACHE_NAME = `asl-repeteur-${VERSION}`;
const CACHE_PREFIXES = ['asl-repeteur-', 'asl-ffe-']; // caches de cette appli (anciens noms inclus)

// Fichiers précachés pour le mode hors-ligne (ajouter ici tout nouveau fichier)
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './style.css',
    './script.js',
    './manifest.json',
    './icons/icon.svg',
    './icons/favicon-32x32.png',
    './icons/apple-touch-icon.png',
    './icons/icon-72x72.png',
    './icons/icon-192x192.png',
    './icons/icon-512x512.png'
];

// Bibliothèques CDN versionnées (contenu immuable) : cache-first pour fonctionner hors ligne
const CDN_CACHE_FIRST = ['https://cdnjs.cloudflare.com/ajax/libs/html2canvas/'];

// ── Installation : précache. PAS de skipWaiting() automatique ──
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) =>
            // Chaque ressource individuellement, en contournant le cache HTTP,
            // pour qu'une erreur ponctuelle ne bloque pas toute l'installation
            Promise.allSettled(
                ASSETS_TO_CACHE.map(url =>
                    cache.add(new Request(url, { cache: 'reload' })).catch(err =>
                        console.warn(`[SW] Impossible de cacher: ${url}`, err)
                    )
                )
            )
        )
    );
});

// ── Activation : suppression des anciens caches de l'appli uniquement ──
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((names) => Promise.all(
                names
                    .filter(name => name !== CACHE_NAME && CACHE_PREFIXES.some(p => name.startsWith(p)))
                    .map(name => caches.delete(name))
            ))
            .then(() => self.clients.claim())
    );
});

// ── Messages de la page ──
self.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'SKIP_WAITING') {
        // Seulement sur confirmation de l'utilisateur (bouton « Mettre à jour »)
        self.skipWaiting();
    } else if (data.type === 'GET_VERSION') {
        if (event.ports && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
    }
});

// ── Stratégies ──

// Stale-while-revalidate : sert le cache, met à jour en arrière-plan
function staleWhileRevalidate(event) {
    const request = event.request;
    const isNavigation = request.mode === 'navigate';
    return caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: isNavigation })
            || (isNavigation ? await cache.match('./index.html') : undefined);

        const network = fetch(request)
            .then((response) => {
                if (response && response.ok && response.type === 'basic') {
                    cache.put(request, response.clone());
                }
                return response;
            })
            .catch(() => null);

        if (cached) {
            event.waitUntil(network); // la mise à jour continue après la réponse
            return cached;
        }
        const response = await network;
        return response || Response.error();
    });
}

// Cache-first : icônes et bibliothèques versionnées
function cacheFirst(request) {
    return caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
            const response = await fetch(request);
            if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
            return response;
        } catch (err) {
            return Response.error();
        }
    });
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    // Origine externe : PeerJS (script + serveur de signalisation), OBS, etc.
    // → réseau direct, rien en cache. (Les WebSockets ne passent jamais par le SW.)
    if (url.origin !== self.location.origin) {
        if (CDN_CACHE_FIRST.some(prefix => request.url.startsWith(prefix))) {
            event.respondWith(cacheFirst(request));
        }
        return;
    }

    // Icônes : cache-first
    if (url.pathname.includes('/icons/') || request.destination === 'image') {
        event.respondWith(cacheFirst(request));
        return;
    }

    // HTML, CSS, JS, manifest : stale-while-revalidate
    if (request.mode === 'navigate' ||
        ['document', 'style', 'script', 'manifest'].includes(request.destination) ||
        /\.(html|css|js|json)$/.test(url.pathname)) {
        event.respondWith(staleWhileRevalidate(event));
    }
    // Le reste : comportement réseau par défaut
});
