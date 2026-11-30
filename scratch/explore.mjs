import { PNG } from "pngjs";
import fs from "node:fs";

const dir = "test-content/Microsoft Solitaire and Casual Games";
for (const f of fs.readdirSync(dir)) {
  const file = `${dir}/${f}`;
  const buf = fs.readFileSync(file);
  const png = PNG.sync.read(buf);
  console.log("====", f, png.width, "x", png.height);
  // sample dominant color: histogram of every 10th pixel
  const hist = new Map();
  for (let y = 0; y < png.height; y += 10) {
    for (let x = 0; x < png.width; x += 10) {
      const i = (y * png.width + x) * 4;
      const key = `${png.data[i] >> 4},${png.data[i+1] >> 4},${png.data[i+2] >> 4}`;
      hist.set(key, (hist.get(key) ?? 0) + 1);
    }
  }
  const top = [...hist.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
  console.log("top colors:", top.map(([k,c]) => `${k} x${c}`).join(" | "));
}
