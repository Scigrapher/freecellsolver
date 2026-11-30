import "./styles.css";
import { FreeCellApp } from "./ui/app";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("Application root was not found.");
}

new FreeCellApp(root);
