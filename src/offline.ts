const CONTROLLER_WAIT_TIMEOUT_MS = 15_000;

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let readinessPromise: Promise<void> | null = null;

function canUseServiceWorker(): boolean {
  return (
    import.meta.env.PROD &&
    typeof window !== "undefined" &&
    "serviceWorker" in navigator
  );
}

export function registerOfflineShell(): Promise<ServiceWorkerRegistration | null> {
  if (!canUseServiceWorker()) {
    return Promise.resolve(null);
  }
  if (registrationPromise) {
    return registrationPromise;
  }

  const scopeUrl = new URL(import.meta.env.BASE_URL, window.location.href);
  const serviceWorkerUrl = new URL("service-worker.js", scopeUrl);
  registrationPromise = navigator.serviceWorker
    .register(serviceWorkerUrl, { scope: scopeUrl.href })
    .catch((error: unknown) => {
      console.warn("FreeCell offline cache registration failed.", error);
      return null;
    });
  return registrationPromise;
}

export function waitForOfflineShell(): Promise<void> {
  if (!canUseServiceWorker()) {
    return Promise.resolve();
  }
  if (!readinessPromise) {
    readinessPromise = waitForController().catch((error: unknown) => {
      console.warn("FreeCell offline cache is not ready.", error);
    });
  }
  return readinessPromise;
}

async function waitForController(): Promise<void> {
  const registration = await registerOfflineShell();
  if (!registration || navigator.serviceWorker.controller) {
    return;
  }

  const worker =
    registration.installing ?? registration.waiting ?? registration.active;
  await new Promise<void>((resolve) => {
    let settled = false;
    let pollTimer = 0;
    let timeoutTimer = 0;

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        checkController,
      );
      worker?.removeEventListener("statechange", checkWorkerState);
      resolve();
    };

    const checkController = (): void => {
      if (navigator.serviceWorker.controller) {
        finish();
      }
    };

    const checkWorkerState = (): void => {
      if (
        navigator.serviceWorker.controller ||
        worker?.state === "redundant"
      ) {
        finish();
      }
    };

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      checkController,
    );
    worker?.addEventListener("statechange", checkWorkerState);
    pollTimer = window.setInterval(checkController, 50);
    timeoutTimer = window.setTimeout(finish, CONTROLLER_WAIT_TIMEOUT_MS);
    checkWorkerState();
  });
}
