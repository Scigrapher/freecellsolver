import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

export interface OfflineServiceWorkerAsset {
  fileName: string;
  content: string | Uint8Array;
}

function listPublicFiles(directory = "public"): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(directory, join(entry.parentPath, entry.name))
        .split(sep)
        .join("/"),
    );
}

export function createOfflineServiceWorkerSource(
  builtAssets: OfflineServiceWorkerAsset[],
  publicAssets: OfflineServiceWorkerAsset[],
): string {
  const sortedBuiltAssets = builtAssets
    .filter(({ fileName }) => !fileName.endsWith(".map"))
    .sort((left, right) => left.fileName.localeCompare(right.fileName));
  const sortedPublicAssets = [...publicAssets].sort((left, right) =>
    left.fileName.localeCompare(right.fileName),
  );
  const precache = [
    ".",
    "./index.html",
    ...sortedBuiltAssets.map(({ fileName }) => `./${fileName}`),
    ...sortedPublicAssets
      .filter(
        ({ fileName }) =>
          !fileName.startsWith("tesseract/core/") &&
          !fileName.startsWith("recognition/corpus/"),
      )
      .map(({ fileName }) => `./${fileName}`),
  ];

  const versionHash = createHash("sha256");
  for (const asset of sortedBuiltAssets) {
    versionHash.update(`built:${asset.fileName}\0`);
    versionHash.update(asset.content);
  }
  for (const asset of sortedPublicAssets) {
    versionHash.update(`public:${asset.fileName}\0`);
    versionHash.update(asset.content);
  }

  const cacheVersion = versionHash.digest("hex").slice(0, 16);
  return `
const CACHE_PREFIX = "freecell-shell-";
const CACHE_NAME = CACHE_PREFIX + ${JSON.stringify(cacheVersion)};
const PRECACHE = ${JSON.stringify(precache, null, 2)};
const PRECACHE_INDEX_URL = new URL("./index.html", self.registration.scope).href;
const pendingFetches = new Map();

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    new URL(request.url).origin !== self.location.origin
  ) {
    return;
  }

  event.respondWith(
    request.mode === "navigate"
      ? networkFirst(request)
      : cacheFirst(request),
  );
});

function normalizedRequestUrl(request) {
  const url = new URL(request.url);
  url.hash = "";
  return url.href;
}

async function matchCurrentCache(requestUrl) {
  const cache = await caches.open(CACHE_NAME);
  return cache.match(requestUrl, { ignoreVary: true });
}

async function fetchAndCache(requestUrl) {
  const pending = pendingFetches.get(requestUrl);
  if (pending) {
    return pending;
  }

  const fetchPromise = fetch(requestUrl)
    .then(async (response) => {
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(requestUrl, response.clone());
      }
      return response;
    })
    .finally(() => pendingFetches.delete(requestUrl));
  pendingFetches.set(requestUrl, fetchPromise);
  return fetchPromise;
}

async function networkFirst(request) {
  const requestUrl = normalizedRequestUrl(request);
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(requestUrl, response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match(requestUrl, { ignoreVary: true })) ||
      (await cache.match(PRECACHE_INDEX_URL, { ignoreVary: true })) ||
      Response.error()
    );
  }
}

async function cacheFirst(request) {
  const requestUrl = normalizedRequestUrl(request);
  const cached = await matchCurrentCache(requestUrl);
  if (cached) {
    return cached;
  }

  try {
    return await fetchAndCache(requestUrl);
  } catch {
    return Response.error();
  }
}
`.trimStart();
}

function offlineServiceWorker(): Plugin {
  const publicFiles = listPublicFiles();

  return {
    name: "freecell-offline-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const builtAssets = Object.keys(bundle)
        .filter((fileName) => !fileName.endsWith(".map"))
        .map((fileName) => {
          const asset = bundle[fileName];
          return {
            fileName,
            content: asset.type === "asset" ? asset.source : asset.code,
          };
        });
      const publicAssets = publicFiles.map((fileName) => ({
        fileName,
        content: readFileSync(join("public", fileName)),
      }));
      const serviceWorker = createOfflineServiceWorkerSource(
        builtAssets,
        publicAssets,
      );

      this.emitFile({
        type: "asset",
        fileName: "service-worker.js",
        source: serviceWorker,
      });
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: {
    // Use onnxruntime-web's external-WASM entry so Vite emits only the
    // pinned JSEP runtime that the app explicitly configures and precaches.
    conditions: ["onnxruntime-web-use-extern-wasm"],
  },
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        recognitionBenchmark: resolve(
          import.meta.dirname,
          "recognition-benchmark.html",
        ),
      },
    },
  },
  plugins: [offlineServiceWorker()],
});
