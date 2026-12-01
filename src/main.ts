import "./styles.css";
import { registerOfflineShell } from "./offline";
import { FreeCellApp } from "./ui/app";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("Application root was not found.");
}

void registerOfflineShell();
new FreeCellApp(root);
