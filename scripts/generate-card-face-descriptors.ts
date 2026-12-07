import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import {
  CARD_COUNT,
  RANK_LABELS,
  SUITS,
  cardCode,
  rankOf,
  sortedDeck,
  suitOf,
} from "../src/solver/cards";
import {
  CARD_FACE_DESCRIPTOR_LAYOUT,
  extractCardFaceDescriptors,
} from "../src/recognition/card-face-descriptor";
import {
  CARD_FACE_PROFILE_ENCODING,
  CARD_FACE_PROFILE_QUANTIZATION_SCALE,
  encodeQuantizedDescriptor,
  validateCardFaceProfileData,
  type CardFaceProfileData,
  type CardFaceProfilePlatform,
  type CardFaceProfileSize,
  type EncodedCardFaceProfile,
} from "../src/recognition/card-face-profile";
import type { RgbaImage } from "../src/recognition/board-geometry";

export type CardFaceFilenameStyle = "numeric" | "legacy";

interface ProfileThemeConfig {
  slug: string;
  label: string;
  directory: string;
}

interface ProfileVariantConfig {
  platform: CardFaceProfilePlatform;
  size: CardFaceProfileSize;
  directory: string;
  idPrefix: string;
  labelPrefix: string;
  normalize?: {
    width: number;
    height: number;
  };
  excludeThemes?: string[];
}

interface PreservedProfilesConfig {
  source: string;
  ids: string[];
}

interface CardFaceProfileConfig {
  defaultProfileId: string;
  sourceRoot?: string;
  filenameStyle?: CardFaceFilenameStyle;
  variants: ProfileVariantConfig[];
  themes: ProfileThemeConfig[];
  preservedProfiles?: PreservedProfilesConfig;
}

export interface ResolvedProfileEntry {
  id: string;
  label: string;
  directory: string;
  platform: CardFaceProfilePlatform;
  size: CardFaceProfileSize;
  normalize?: {
    width: number;
    height: number;
  };
}

const DEFAULT_CONFIG = "scripts/card-face-profiles.config.json";
const DEFAULT_OUTPUT = "src/recognition/profiles/ms-themes.profile.json";

/**
 * Theme-card filenames use numeric ranks and lowercase suit suffixes:
 * 1s.png is the ace of spades, 11h.png is the jack of hearts, and so on.
 */
export function cardFaceFilename(
  card: number,
  style: CardFaceFilenameStyle = "numeric",
): string {
  if (style === "legacy") {
    return `${cardCode(card)}.png`;
  }
  return `${rankOf(card) + 1}${SUITS[suitOf(card)].toLowerCase()}.png`;
}

export function decodePng(path: string): RgbaImage {
  const png = PNG.sync.read(readFileSync(path));
  return {
    data: new Uint8ClampedArray(
      png.data.buffer,
      png.data.byteOffset,
      png.data.byteLength,
    ),
    width: png.width,
    height: png.height,
  };
}

export function loadThemeCardImage(
  directory: string,
  card: number,
  style: CardFaceFilenameStyle = "numeric",
): { path: string; image: RgbaImage } {
  const path = join(directory, cardFaceFilename(card, style));
  if (!existsSync(path)) {
    throw new Error(
      `Missing card face ${cardFaceFilename(card, style)} in ${directory}.`,
    );
  }
  return { path, image: decodePng(path) };
}

function resizeRgbaImage(
  image: RgbaImage,
  width: number,
  height: number,
): RgbaImage {
  if (image.width === width && image.height === height) {
    return image;
  }
  const output = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = ((y + 0.5) * image.height) / height - 0.5;
    const y0 = Math.max(
      0,
      Math.min(image.height - 1, Math.floor(sourceY)),
    );
    const y1 = Math.min(image.height - 1, y0 + 1);
    const ty = sourceY - y0;
    for (let x = 0; x < width; x += 1) {
      const sourceX = ((x + 0.5) * image.width) / width - 0.5;
      const x0 = Math.max(
        0,
        Math.min(image.width - 1, Math.floor(sourceX)),
      );
      const x1 = Math.min(image.width - 1, x0 + 1);
      const tx = sourceX - x0;
      for (let channel = 0; channel < 4; channel += 1) {
        const at = (sampleX: number, sampleY: number) =>
          image.data[
            (sampleY * image.width + sampleX) * 4 + channel
          ];
        output[(y * width + x) * 4 + channel] =
          at(x0, y0) * (1 - tx) * (1 - ty) +
          at(x1, y0) * tx * (1 - ty) +
          at(x0, y1) * (1 - tx) * ty +
          at(x1, y1) * tx * ty;
      }
    }
  }
  return { data: output, width, height };
}

export function resolveProfileEntries(
  config: CardFaceProfileConfig,
): ResolvedProfileEntry[] {
  const entries: ResolvedProfileEntry[] = [];
  for (const variant of config.variants) {
    const excluded = new Set(variant.excludeThemes ?? []);
    for (const theme of config.themes) {
      if (excluded.has(theme.slug)) {
        continue;
      }
      entries.push({
        id: `${variant.idPrefix}-${theme.slug}`,
        label: `${variant.labelPrefix} ${theme.label}`,
        directory: join(variant.directory, theme.directory),
        platform: variant.platform,
        size: variant.size,
        normalize: variant.normalize,
      });
    }
  }
  return entries;
}

export function buildCardFaceProfile(
  entry: ResolvedProfileEntry,
  sourceRoot: string,
  filenameStyle: CardFaceFilenameStyle = "numeric",
): EncodedCardFaceProfile {
  const rankTemplates = RANK_LABELS.map(() => [] as string[]);
  const suitTemplates = SUITS.map(() => [] as string[]);
  const stripTemplates: string[] = Array.from({ length: CARD_COUNT });
  let cardAspectRatio = 0;
  const directory = resolve(sourceRoot, entry.directory);

  for (const card of sortedDeck()) {
    const filename = cardFaceFilename(card, filenameStyle);
    const sourceImage = loadThemeCardImage(
      directory,
      card,
      filenameStyle,
    ).image;
    const image =
      entry.normalize === undefined
        ? sourceImage
        : resizeRgbaImage(
            sourceImage,
            entry.normalize.width,
            entry.normalize.height,
          );
    const aspect = image.height / image.width;
    if (cardAspectRatio === 0) {
      cardAspectRatio = aspect;
    } else if (Math.abs(cardAspectRatio - aspect) > 0.001) {
      throw new Error(
        `Card ${filename} in ${entry.id} uses an inconsistent aspect ratio.`,
      );
    }
    const descriptors = extractCardFaceDescriptors(
      image,
      card,
      CARD_FACE_DESCRIPTOR_LAYOUT,
    );
    rankTemplates[rankOf(card)].push(
      encodeQuantizedDescriptor(
        descriptors.rank,
        CARD_FACE_PROFILE_QUANTIZATION_SCALE,
      ),
    );
    stripTemplates[card] = encodeQuantizedDescriptor(
      descriptors.strip,
      CARD_FACE_PROFILE_QUANTIZATION_SCALE,
    );
    suitTemplates[suitOf(card)].push(
      encodeQuantizedDescriptor(
        descriptors.suit,
        CARD_FACE_PROFILE_QUANTIZATION_SCALE,
      ),
    );
  }

  return {
    id: entry.id,
    label: entry.label,
    platform: entry.platform,
    size: entry.size,
    cardAspectRatio,
    layout: CARD_FACE_DESCRIPTOR_LAYOUT,
    suitIsRed: SUITS.map((_, suit) => suit === 1 || suit === 2),
    rankTemplates,
    suitTemplates,
    stripTemplates,
  };
}

function loadPreservedProfiles(
  config: PreservedProfilesConfig,
): EncodedCardFaceProfile[] {
  const sourcePath = resolve(config.source);
  if (!existsSync(sourcePath)) {
    throw new Error(
      `Preserved profile source ${config.source} does not exist.`,
    );
  }
  // Reading the existing output is intentional: it keeps profile ids that do
  // not have a corresponding image set in the current theme-card archive.
  const data = JSON.parse(readFileSync(sourcePath, "utf8")) as
    CardFaceProfileData;
  const ids = new Set(config.ids);
  return data.profiles
    .filter((profile) => ids.has(profile.id))
    .map((profile) => ({
      ...profile,
      platform: profile.platform ?? "uwp",
      size: profile.size ?? "large",
      label: profile.label.includes("UWP")
        ? profile.label
        : `${profile.label.replace("Microsoft Solitaire", "Microsoft Solitaire UWP Large")}`,
    }));
}

function descriptorCharacterCount(data: CardFaceProfileData): number {
  return data.profiles.reduce(
    (total, profile) =>
      total +
      profile.rankTemplates.flat().reduce(
        (sum, value) => sum + value.length,
        0,
      ) +
      profile.suitTemplates
        .flat()
        .reduce((sum, value) => sum + value.length, 0) +
      profile.stripTemplates.reduce(
        (sum, value) => sum + value.length,
        0,
      ),
    0,
  );
}

function isDirectExecution(): boolean {
  const invokedPath = process.argv[1];
  if (!invokedPath) {
    return false;
  }
  return (
    resolve(invokedPath).toLowerCase() ===
    resolve(fileURLToPath(import.meta.url)).toLowerCase()
  );
}

function main(): void {
  const configPath = resolve(process.argv[2] ?? DEFAULT_CONFIG);
  const outputPath = resolve(process.argv[3] ?? DEFAULT_OUTPUT);
  const config = JSON.parse(
    readFileSync(configPath, "utf8"),
  ) as CardFaceProfileConfig;
  const sourceRoot = resolve(config.sourceRoot ?? "scratch/theme-cards");
  const filenameStyle = config.filenameStyle ?? "numeric";
  const entries = resolveProfileEntries(config);
  const generatedProfiles = entries.map((entry) =>
    buildCardFaceProfile(entry, sourceRoot, filenameStyle),
  );
  const preservedProfiles = config.preservedProfiles
    ? loadPreservedProfiles(config.preservedProfiles)
    : [];
  const profiles = [...generatedProfiles, ...preservedProfiles];
  const output: CardFaceProfileData = {
    schemaVersion: 2,
    encoding: CARD_FACE_PROFILE_ENCODING,
    quantizationScale: CARD_FACE_PROFILE_QUANTIZATION_SCALE,
    defaultProfileId: config.defaultProfileId,
    profiles,
  };
  validateCardFaceProfileData(output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(
    `Wrote ${output.profiles.length} profile(s), ${CARD_COUNT} cards each, ${descriptorCharacterCount(output)} encoded descriptor characters to ${outputPath}.\n`,
  );
}

if (isDirectExecution()) {
  main();
}
