import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { createOfflineServiceWorkerSource } from "../vite.config";

const scope = "https://example.test/freecell/";
const workerUrl = `${scope}assets/search.worker-abc123.js`;

interface MockResponseOptions {
  ok?: boolean;
  status?: number;
  type?: string;
}

class MockResponse {
  readonly body: string;
  readonly ok: boolean;
  readonly status: number;
  readonly type: string;

  constructor(body: string, options: MockResponseOptions = {}) {
    this.body = body;
    this.ok = options.ok ?? true;
    this.status = options.status ?? 200;
    this.type = options.type ?? "basic";
  }

  clone(): MockResponse {
    return new MockResponse(this.body, {
      ok: this.ok,
      status: this.status,
      type: this.type,
    });
  }

  static error(): MockResponse {
    return new MockResponse("", { ok: false, status: 0, type: "error" });
  }
}

class MockCache {
  readonly entries = new Map<string, MockResponse>();
  readonly addedUrls: string[][] = [];

  async addAll(urls: string[]): Promise<void> {
    this.addedUrls.push([...urls]);
    for (const url of urls) {
      this.entries.set(new URL(url, scope).href, new MockResponse(`cached:${url}`));
    }
  }

  async match(requestUrl: string): Promise<MockResponse | undefined> {
    return this.entries.get(normalizeUrl(requestUrl))?.clone();
  }

  async put(requestUrl: string, response: MockResponse): Promise<void> {
    this.entries.set(normalizeUrl(requestUrl), response.clone());
  }
}

function normalizeUrl(requestUrl: string): string {
  return new URL(requestUrl, scope).href;
}

async function loadServiceWorker(source: string, fetchMock = vi.fn()) {
  const listeners = new Map<string, (event: unknown) => void>();
  const caches = new Map<string, MockCache>();
  const cacheStorage = {
    open: async (name: string) => {
      let cache = caches.get(name);
      if (!cache) {
        cache = new MockCache();
        caches.set(name, cache);
      }
      return cache;
    },
    keys: async () => [...caches.keys()],
    delete: async (name: string) => caches.delete(name),
  };
  const serviceWorkerGlobal = {
    location: { origin: "https://example.test" },
    registration: { scope },
    clients: { claim: vi.fn(async () => undefined) },
    skipWaiting: vi.fn(async () => undefined),
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
  };

  runInNewContext(source, {
    self: serviceWorkerGlobal,
    caches: cacheStorage,
    fetch: fetchMock,
    Response: MockResponse,
    URL,
    Map,
    Promise,
  });

  async function dispatch(
    type: string,
    event: Record<string, unknown>,
  ): Promise<void> {
    const listener = listeners.get(type);
    if (!listener) {
      throw new Error(`Missing ${type} listener`);
    }
    listener(event);
    const waitUntil = event.waitUntil as ((promise: Promise<unknown>) => void)
      | undefined;
    if (waitUntil && event.waitUntilPromise) {
      await event.waitUntilPromise;
    }
  }

  return { caches, cacheStorage, dispatch, listeners, fetchMock };
}

describe("offline service worker generation", () => {
  it("precaches every built solver asset and shell file", () => {
    const source = createOfflineServiceWorkerSource(
      [
        { fileName: "assets/index-app.js", content: "app bundle" },
        {
          fileName: "assets/search.worker-abc123.js",
          content: "worker bundle",
        },
        {
          fileName: "assets/ort-wasm-simd-threaded.jsep-abc123.wasm",
          content: "onnx runtime wasm",
        },
        { fileName: "assets/index-app.js.map", content: "source map" },
      ],
      [
        { fileName: "manifest.webmanifest", content: "{}" },
        { fileName: "tesseract/core/runtime.js", content: "lazy core" },
        {
          fileName: "recognition/corpus/images/example.jpg",
          content: "benchmark image",
        },
        {
          fileName: "models/freecell-card-classifier-v1.onnx",
          content: "model",
        },
        {
          fileName: "models/freecell-card-classifier-v1.json",
          content: "manifest",
        },
      ],
    );

    expect(source).toContain('"./assets/index-app.js"');
    expect(source).toContain('"./assets/search.worker-abc123.js"');
    expect(source).toContain(
      '"./assets/ort-wasm-simd-threaded.jsep-abc123.wasm"',
    );
    expect(source).toContain(
      '"./models/freecell-card-classifier-v1.onnx"',
    );
    expect(source).toContain(
      '"./models/freecell-card-classifier-v1.json"',
    );
    expect(source).toContain('"./manifest.webmanifest"');
    expect(source).not.toContain("index-app.js.map");
    expect(source).not.toContain("tesseract/core/runtime.js");
    expect(source).not.toContain("recognition/corpus/images/example.jpg");
    expect(source).toContain("cache.match(requestUrl, { ignoreVary: true })");
    expect(source).toContain("pendingFetches.get(requestUrl)");
  });

  it("serves the precached worker without fetching it again", async () => {
    const source = createOfflineServiceWorkerSource(
      [
        {
          fileName: "assets/search.worker-abc123.js",
          content: "worker bundle",
        },
      ],
      [],
    );
    const fetchMock = vi.fn(async () => new MockResponse("network"));
    const runtime = await loadServiceWorker(source, fetchMock);

    let installPromise: Promise<unknown> | undefined;
    await runtime.dispatch("install", {
      waitUntil: (promise: Promise<unknown>) => {
        installPromise = promise;
      },
      get waitUntilPromise() {
        return installPromise;
      },
    });
    fetchMock.mockClear();

    let responsePromise: Promise<MockResponse> | undefined;
    await runtime.dispatch("fetch", {
      request: {
        url: workerUrl,
        method: "GET",
        mode: "same-origin",
      },
      respondWith: (promise: Promise<MockResponse>) => {
        responsePromise = promise;
      },
    });
    const response = await responsePromise;

    expect(response?.body).toBe(`cached:./assets/search.worker-abc123.js`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent cache misses for the same worker URL", async () => {
    const source = createOfflineServiceWorkerSource([], []);
    const response = new MockResponse("worker network response");
    const fetchMock = vi.fn(async () => response);
    const runtime = await loadServiceWorker(source, fetchMock);

    const requests = Array.from({ length: 4 }, () => {
      let responsePromise: Promise<MockResponse> | undefined;
      runtime.dispatch("fetch", {
        request: {
          url: workerUrl,
          method: "GET",
          mode: "same-origin",
        },
        respondWith: (promise: Promise<MockResponse>) => {
          responsePromise = promise;
        },
      });
      return responsePromise;
    });
    const responses = await Promise.all(requests);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(responses.every((item) => item?.body === "worker network response")).toBe(
      true,
    );
  });
});
