import "./styles.css";
import { FreeCellApp } from "./ui/app";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("Application root was not found.");
}

new FreeCellApp(root);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => {
      console.warn("FreeCell offline cache registration failed.", error);
    });
  });
}
