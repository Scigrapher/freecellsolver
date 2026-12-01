import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

function listPublicFiles(directory = "public"): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(directory, join(entry.parentPath, entry.name))
        .split(sep)
        .join("/"),
    );
}

function offlineServiceWorker(): Plugin {
  const publicFiles = listPublicFiles();

  return {
    name: "freecell-offline-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const builtFiles = Object.keys(bundle)
        .filter((fileName) => !fileName.endsWith(".map"))
        .sort();
      const precache = [
        ".",
        "./index.html",
        ...builtFiles,
        ...publicFiles.filter(
          (fileName) => !fileName.startsWith("tesseract/core/"),
        ),
      ].map((fileName) =>
        fileName.startsWith(".") ? fileName : `./${fileName}`,
      );

      const versionHash = createHash("sha256");
      for (const fileName of builtFiles) {
        versionHash.update(fileName);
        const asset = bundle[fileName];
        versionHash.update(
          asset.type === "asset" ? String(asset.source) : asset.code,
        );
      }
      for (const fileName of publicFiles) {
        versionHash.update(fileName);
        versionHash.update(readFileSync(join("public", fileName)));
      }

      const cacheVersion = versionHash.digest("hex").slice(0, 16);
      const serviceWorker = `
const CACHE_PREFIX = "freecell-shell-";
const CACHE_NAME = CACHE_PREFIX + ${JSON.stringify(cacheVersion)};
const PRECACHE = ${JSON.stringify(precache, null, 2)};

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

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match(request)) ||
      (await cache.match("./index.html")) ||
      Response.error()
    );
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) {
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    return Response.error();
  }
}
`.trimStart();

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
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
  },
  plugins: [offlineServiceWorker()],
});
