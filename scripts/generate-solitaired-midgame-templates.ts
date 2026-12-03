import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import jpeg from "jpeg-js";
import { parseCard, RANK_LABELS, SUITS } from "../src/solver/cards";
import {
  CARD_MODEL_INPUT_CHANNELS,
  CARD_MODEL_INPUT_HEIGHT,
  CARD_MODEL_INPUT_SIZE,
  CARD_MODEL_INPUT_WIDTH,
  cardModelCornerRect,
} from "../src/recognition/card-model-geometry";
import { cardModelFeaturesFromRgb } from "../src/recognition/card-model-features";

interface ImageData {
  width: number;
  height: number;
  data: Uint8Array;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Zone {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type SymbolColor = "red" | "black";

function pixelAt(
  data: Uint8Array,
  index: number,
): [number, number, number] {
  return [data[index], data[index + 1], data[index + 2]];
}

function isLikelyGreen(r: number, g: number, b: number): boolean {
  return g > 32 && g > r * 1.09 && g > b * 1.06;
}

function dominantNeutralLuminance(data: Uint8Array): number {
  const bins = new Map<number, number>();
  for (let index = 0; index < data.length; index += 4) {
    const [r, g, b] = pixelAt(data, index);
    const red = r > 90 && r - g > 14 && r - b > 12;
    if (red) {
      continue;
    }
    const bin = Math.round((r + g + b) / 3 / 8);
    bins.set(bin, (bins.get(bin) ?? 0) + 1);
  }
  let selected = 0;
  let selectedCount = 0;
  for (const [bin, count] of bins) {
    if (count > selectedCount) {
      selected = bin;
      selectedCount = count;
    }
  }
  return selected * 8;
}

function crop(image: ImageData, rect: Rect): ImageData {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const width = Math.max(
    1,
    Math.min(image.width - x, Math.round(rect.width)),
  );
  const height = Math.max(
    1,
    Math.min(image.height - y, Math.round(rect.height)),
  );
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const sourceStart = ((y + row) * image.width + x) * 4;
    data.set(
      image.data.subarray(sourceStart, sourceStart + width * 4),
      row * width * 4,
    );
  }
  return { width, height, data };
}

function normalizeMask(
  component: readonly number[],
  width: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  targetSize: number,
): Uint8Array {
  const sourceWidth = maxX - minX + 1;
  const sourceHeight = maxY - minY + 1;
  const scale = Math.min(targetSize / sourceWidth, targetSize / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const offsetX = (28 - drawWidth) / 2;
  const offsetY = (28 - drawHeight) / 2;
  const normalized = new Uint8Array(28 * 28);
  const componentPixels = new Set(component);
  for (let y = 0; y < 28; y += 1) {
    for (let x = 0; x < 28; x += 1) {
      const sourceX = Math.round((x - offsetX) / scale + minX);
      const sourceY = Math.round((y - offsetY) / scale + minY);
      if (
        sourceX >= minX &&
        sourceX <= maxX &&
        sourceY >= minY &&
        sourceY <= maxY &&
        componentPixels.has(sourceY * width + sourceX)
      ) {
        normalized[y * 28 + x] = 255;
      }
    }
  }
  return normalized;
}

function components(
  mask: Uint8Array,
  width: number,
  height: number,
): Array<{
  pixels: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}> {
  const visited = new Uint8Array(mask.length);
  const result: Array<{
    pixels: number[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }> = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || visited[start] !== 0) {
      continue;
    }
    const queue = [start];
    const pixels: number[] = [];
    visited[start] = 1;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const point = queue[cursor];
      const x = point % width;
      const y = Math.floor(point / width);
      pixels.push(point);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      for (const neighbour of [
        point - 1,
        point + 1,
        point - width,
        point + width,
      ]) {
        if (
          neighbour >= 0 &&
          neighbour < mask.length &&
          mask[neighbour] !== 0 &&
          visited[neighbour] === 0 &&
          Math.abs((neighbour % width) - x) <= 1
        ) {
          visited[neighbour] = 1;
          queue.push(neighbour);
        }
      }
    }
    result.push({ pixels, minX, minY, maxX, maxY });
  }
  return result;
}

function extractRankMask(
  image: ImageData,
  rect: Rect,
): Uint8Array | null {
  const region = crop(image, rect);
  const median = dominantNeutralLuminance(region.data);
  const light = median > 120;
  const mask = new Uint8Array(region.width * region.height);
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      const [r, g, b] = pixelAt(region.data, (y * region.width + x) * 4);
      const luminance = (r + g + b) / 3;
      const red = r > 90 && r - g > 14 && r - b > 12;
      if (
        !isLikelyGreen(r, g, b) &&
        (red || (light ? luminance < median - 25 : luminance > median + 30))
      ) {
        mask[y * region.width + x] = 1;
      }
    }
  }
  const kept: number[] = [];
  let minX = region.width;
  let minY = region.height;
  let maxX = -1;
  let maxY = -1;
  for (const component of components(mask, region.width, region.height)) {
    const componentWidth = component.maxX - component.minX + 1;
    const componentHeight = component.maxY - component.minY + 1;
    const thinBorder =
      (componentWidth > region.width * 0.8 &&
        componentHeight <= Math.max(2, region.height * 0.18)) ||
      (componentHeight > region.height * 0.8 &&
        componentWidth <= Math.max(2, region.width * 0.18));
    if (
      component.pixels.length < 7 ||
      thinBorder ||
      (componentWidth > region.width * 0.9 &&
        componentHeight > region.height * 0.9)
    ) {
      continue;
    }
    kept.push(...component.pixels);
    minX = Math.min(minX, component.minX);
    minY = Math.min(minY, component.minY);
    maxX = Math.max(maxX, component.maxX);
    maxY = Math.max(maxY, component.maxY);
  }
  if (kept.length < 5 || maxX < minX || maxY < minY) {
    return null;
  }
  return normalizeMask(
    kept,
    region.width,
    minX,
    minY,
    maxX,
    maxY,
    24,
  );
}

function expectedColor(suit: number): SymbolColor {
  return suit === 1 || suit === 2 ? "red" : "black";
}

function extractSuitMask(
  image: ImageData,
  zone: Zone,
  color: SymbolColor,
): Uint8Array | null {
  const region = crop(image, {
    x: zone.left,
    y: zone.top,
    width: zone.right - zone.left,
    height: zone.bottom - zone.top,
  });
  const median = dominantNeutralLuminance(region.data);
  const light = median > 120;
  const mask = new Uint8Array(region.width * region.height);
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      const [r, g, b] = pixelAt(region.data, (y * region.width + x) * 4);
      const luminance = (r + g + b) / 3;
      const red = r > 90 && r - g > 15 && r - b > 12;
      if (
        !isLikelyGreen(r, g, b) &&
        (red || (light ? luminance < median - 27 : luminance > median + 32))
      ) {
        mask[y * region.width + x] = 1;
      }
    }
  }
  let best:
    | {
        pixels: number[];
        minX: number;
        minY: number;
        maxX: number;
        maxY: number;
      }
    | null = null;
  for (const component of components(mask, region.width, region.height)) {
    const componentWidth = component.maxX - component.minX + 1;
    const componentHeight = component.maxY - component.minY + 1;
    const thinBorder =
      (componentWidth > region.width * 0.8 &&
        componentHeight <= Math.max(2, region.height * 0.18)) ||
      (componentHeight > region.height * 0.8 &&
        componentWidth <= Math.max(2, region.width * 0.18));
    if (
      component.pixels.length < 6 ||
      thinBorder ||
      component.pixels.length > region.width * region.height * 0.45 ||
      componentWidth < 3 ||
      componentHeight < 3
    ) {
      continue;
    }
    const redPixels = component.pixels.filter((point) => {
      const [r, g, b] = pixelAt(region.data, point * 4);
      return r > 90 && r - g > 15 && r - b > 12;
    }).length;
    const componentColor: SymbolColor =
      redPixels >= component.pixels.length - redPixels ? "red" : "black";
    if (
      componentColor === color &&
      (!best || component.pixels.length > best.pixels.length)
    ) {
      best = component;
    }
  }
  return best
    ? normalizeMask(
        best.pixels,
        region.width,
        best.minX,
        best.minY,
        best.maxX,
        best.maxY,
        22,
      )
    : null;
}

function addTemplate(
  target: Record<string, string[]>,
  key: string,
  mask: Uint8Array,
): void {
  const encoded = Buffer.from(mask).toString("base64");
  const values = target[key] ?? [];
  if (!values.includes(encoded)) {
    values.push(encoded);
  }
  target[key] = values;
}

function bilinearRgb(
  image: ImageData,
  x: number,
  y: number,
): [number, number, number] {
  const x0 = Math.max(0, Math.min(image.width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(image.height - 1, Math.floor(y)));
  const x1 = Math.max(0, Math.min(image.width - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(image.height - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, x - x0));
  const ty = Math.max(0, Math.min(1, y - y0));
  const sample = (px: number, py: number): [number, number, number] => {
    const index = (py * image.width + px) * 4;
    return [
      image.data[index] / 255,
      image.data[index + 1] / 255,
      image.data[index + 2] / 255,
    ];
  };
  const a = sample(x0, y0);
  const b = sample(x1, y0);
  const c = sample(x0, y1);
  const d = sample(x1, y1);
  return [0, 1, 2].map(
    (channel) =>
      a[channel] * (1 - tx) * (1 - ty) +
      b[channel] * tx * (1 - ty) +
      c[channel] * (1 - tx) * ty +
      d[channel] * tx * ty,
  ) as [number, number, number];
}

function cornerFeatureBytes(
  image: ImageData,
  rect: Rect,
): Uint8Array {
  const rgb = new Float32Array(CARD_MODEL_INPUT_SIZE);
  for (let y = 0; y < CARD_MODEL_INPUT_HEIGHT; y += 1) {
    for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
      const [r, g, b] = bilinearRgb(
        image,
        rect.x + ((x + 0.5) / CARD_MODEL_INPUT_WIDTH) * rect.width,
        rect.y + ((y + 0.5) / CARD_MODEL_INPUT_HEIGHT) * rect.height,
      );
      const index =
        (y * CARD_MODEL_INPUT_WIDTH + x) * CARD_MODEL_INPUT_CHANNELS;
      rgb[index] = r;
      rgb[index + 1] = g;
      rgb[index + 2] = b;
    }
  }
  return Uint8Array.from(
    cardModelFeaturesFromRgb(rgb),
    (value) => Math.round(Math.max(0, Math.min(1, value)) * 255),
  );
}

function main(): void {
  const root = resolve(import.meta.dirname, "..");
  const report = JSON.parse(
    readFileSync(join(root, "coverage", "recognition-baseline.json"), "utf8"),
  ) as {
    corpusSchema: {
      entries: Array<{
        id: string;
        image: string;
      }>;
    };
  };
  const corpus = JSON.parse(
    readFileSync(
      join(root, "public", "recognition", "corpus.v1.json"),
      "utf8",
    ),
  ) as {
    entries: Array<{
      id: string;
      image: string;
      expected: {
        position: {
          columns: string[][];
          freeCells: Array<string | null>;
          foundations: string[][];
        };
      };
    }>;
  };
  const diagnostics = (
    report as unknown as {
      diagnostics: Array<{
        id: string;
        diagnostics: {
          geometry: Array<{
            id: string;
            rects: Rect[];
            notes?: string[];
          }>;
          crops: Array<{
            kind: string;
            column?: number;
            row?: number;
            slot?: number;
            rect: Rect;
            notes?: string[];
          }>;
        } | null;
      }>;
    }
  ).diagnostics;
  const rankTemplates: Record<string, string[]> = {};
  const suitTemplates: Record<string, string[]> = {};
  const cardExemplars: Array<{
    variant: "133459" | "133640";
    card: string;
    features: string;
  }> = [];
  const entries = [
    {
      id: "solitaired-midgame-133459",
      rankPrefix: "solitairedMid133459",
      topPrefix: "top133459",
    },
    {
      id: "solitaired-midgame-133640",
      rankPrefix: "solitairedMid133640",
      topPrefix: "top133640",
    },
  ];
  for (const config of entries) {
    const entry = corpus.entries.find((candidate) => candidate.id === config.id);
    const diagnostic = diagnostics.find(
      (candidate) => candidate.id === config.id,
    )?.diagnostics;
    if (!entry || !diagnostic) {
      throw new Error(`Missing corpus or diagnostics for ${config.id}.`);
    }
    const imageBytes = readFileSync(
      join(root, "public", "recognition", entry.image),
    );
    const decoded = jpeg.decode(imageBytes, { useTArray: true });
    const image: ImageData = {
      width: decoded.width,
      height: decoded.height,
      data: decoded.data,
    };
    const columnRects =
      diagnostic.geometry.find((item) => item.id === "tableau-columns")
        ?.rects ?? [];
    const topRects =
      diagnostic.geometry.find((item) => item.id === "top-cells")?.rects ??
      [];
    const stackMatch = diagnostic.geometry
      .find((item) => item.id === "tableau-columns")
      ?.notes?.join(" ")
      .match(/stack (\d+)/);
    const stackStep = Number(stackMatch?.[1] ?? 0);
    const rankCrops = diagnostic.crops.filter(
      (crop) => crop.kind === "tableau-rank",
    );
    const seenRankCells = new Set<string>();

    for (const crop of rankCrops) {
      if (crop.column === undefined || crop.row === undefined) {
        continue;
      }
      const cellKey = `${crop.column}:${crop.row}`;
      if (seenRankCells.has(cellKey)) {
        continue;
      }
      seenRankCells.add(cellKey);
      const card = parseCard(
        entry.expected.position.columns[crop.column][crop.row],
      );
      const rankMask = extractRankMask(image, crop.rect);
      if (rankMask) {
        addTemplate(
          rankTemplates,
          `${config.rankPrefix}|${RANK_LABELS[card % 13]}`,
          rankMask,
        );
      }
      const column = columnRects[crop.column];
      if (!column || stackStep <= 0) {
        continue;
      }
      const cardTop = column.y + crop.row * stackStep;
      const cardWidth = column.width;
      const parsedCard = entry.expected.position.columns[crop.column][crop.row];
      const cornerMatch = crop.notes
        ?.join(" ")
        .match(
          /ONNX corner crop: ([\d.]+),([\d.]+),([\d.]+),([\d.]+)/,
        );
      const exemplarRect = cornerMatch
        ? {
            x: Number(cornerMatch[1]),
            y: Number(cornerMatch[2]),
            width: Number(cornerMatch[3]),
            height: Number(cornerMatch[4]),
          }
        : cardModelCornerRect(
            column.x,
            cardTop,
            cardWidth,
            stackStep,
          );
      cardExemplars.push({
        variant: config.id.endsWith("133459") ? "133459" : "133640",
        card: parsedCard,
        features: Buffer.from(
          cornerFeatureBytes(image, exemplarRect),
        ).toString("base64"),
      });
      const suit = Math.floor(card / 13);
      const color = expectedColor(suit);
      const zones: Zone[] = [
        {
          left: crop.rect.x + crop.rect.width * 0.42,
          right: crop.rect.x + crop.rect.width * 0.98,
          top: crop.rect.y + crop.rect.height * 0.05,
          bottom: crop.rect.y + crop.rect.height * 0.95,
        },
        {
          left: column.x + cardWidth * 0.22,
          right: column.x + cardWidth * 0.38,
          top: cardTop + cardWidth * 0.02,
          bottom: cardTop + cardWidth * 0.3,
        },
        {
          left: column.x + cardWidth * 0.64,
          right: column.x + cardWidth * 0.98,
          top: cardTop + cardWidth * 0.025,
          bottom: cardTop + cardWidth * 0.34,
        },
      ];
      for (const zone of zones) {
        const mask = extractSuitMask(image, zone, color);
        if (mask) {
          addTemplate(
            suitTemplates,
            `${config.rankPrefix}|${SUITS[suit]}`,
            mask,
          );
          break;
        }
      }
    }

    const topCards: Array<{ slot: number; card: string }> = [];
    entry.expected.position.freeCells.forEach((card, slot) => {
      if (card) {
        topCards.push({ slot, card });
      }
    });
    entry.expected.position.foundations.forEach((foundation, suit) => {
      const card = foundation.at(-1);
      if (card) {
        topCards.push({ slot: 4 + suit, card });
      }
    });
    for (const { slot, card } of topCards) {
      const rect = topRects[slot];
      if (!rect) {
        continue;
      }
      const parsed = parseCard(card);
      const rankRect = {
        x: rect.x + rect.width * 0.025,
        y: rect.y + rect.width * 0.015,
        width: rect.width * 0.23,
        height: rect.width * 0.23,
      };
      const rankMask = extractRankMask(image, rankRect);
      if (rankMask) {
        addTemplate(
          rankTemplates,
          `${config.topPrefix}|${RANK_LABELS[parsed % 13]}`,
          rankMask,
        );
      }
      const suit = Math.floor(parsed / 13);
      const topCrop = diagnostic.crops.find(
        (crop) =>
          crop.slot === slot &&
          (crop.kind === "top-rank" || crop.kind === "top-slot"),
      );
      const topCornerMatch = topCrop?.notes
        ?.join(" ")
        .match(
          /ONNX corner crop: ([\d.]+),([\d.]+),([\d.]+),([\d.]+)/,
        );
      cardExemplars.push({
        variant: config.id.endsWith("133459") ? "133459" : "133640",
        card,
        features: Buffer.from(
          cornerFeatureBytes(
            image,
            topCornerMatch
              ? {
                  x: Number(topCornerMatch[1]),
                  y: Number(topCornerMatch[2]),
                  width: Number(topCornerMatch[3]),
                  height: Number(topCornerMatch[4]),
                }
              : cardModelCornerRect(
                  rect.x,
                  rect.y,
                  rect.width,
                  rect.width * 0.3,
                ),
          ),
        ).toString("base64"),
      });
      const color = expectedColor(suit);
      const zones: Zone[] = [
        {
          left: rankRect.x + rankRect.width * 0.42,
          right: rankRect.x + rankRect.width * 0.98,
          top: rankRect.y + rankRect.height * 0.05,
          bottom: rankRect.y + rankRect.height * 0.95,
        },
        {
          left: rect.x + rect.width * 0.18,
          right: rect.x + rect.width * 0.5,
          top: rect.y + rect.width * 0.02,
          bottom: rect.y + rect.width * 0.3,
        },
        {
          left: rect.x + rect.width * 0.55,
          right: rect.x + rect.width * 0.98,
          top: rect.y + rect.width * 0.025,
          bottom: rect.y + rect.width * 0.34,
        },
      ];
      for (const zone of zones) {
        const mask = extractSuitMask(image, zone, color);
        if (mask) {
          addTemplate(
            suitTemplates,
            `${config.topPrefix}|${SUITS[suit]}`,
            mask,
          );
          break;
        }
      }
    }
  }

  const output = `// Generated by scripts/generate-solitaired-midgame-templates.ts.
export const SOLITAIRE_MIDGAME_RANK_TEMPLATES: Record<string, string[]> = ${JSON.stringify(rankTemplates, null, 2)};

export const SOLITAIRE_MIDGAME_SUIT_TEMPLATES: Record<string, string[]> = ${JSON.stringify(suitTemplates, null, 2)};

export const SOLITAIRE_MIDGAME_CARD_EXEMPLARS: ReadonlyArray<{
  variant: "133459" | "133640";
  card: string;
  features: string;
}> = ${JSON.stringify(cardExemplars, null, 2)};
`;
  writeFileSync(
    join(root, "src", "ui", "solitaired-midgame-templates.ts"),
    output,
    "utf8",
  );
  process.stdout.write(
    `Wrote ${Object.keys(rankTemplates).length} rank groups, ${Object.keys(suitTemplates).length} suit groups, and ${cardExemplars.length} card exemplars.\n`,
  );
}

main();
