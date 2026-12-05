import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
  type EncodedCardFaceProfile,
} from "../src/recognition/card-face-profile";
import type { RgbaImage } from "../src/recognition/board-geometry";

interface ProfileConfigEntry {
  id: string;
  label: string;
  directory: string;
}

interface CardFaceProfileConfig {
  defaultProfileId: string;
  sourceRoot?: string;
  profiles: ProfileConfigEntry[];
}

const DEFAULT_CONFIG = "scripts/card-face-profiles.config.json";
const DEFAULT_OUTPUT = "src/recognition/profiles/ms-themes.profile.json";

function decodePng(path: string): RgbaImage {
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

function buildProfile(
  entry: ProfileConfigEntry,
  sourceRoot?: string,
): EncodedCardFaceProfile {
  const rankTemplates = RANK_LABELS.map(() => [] as string[]);
  const suitTemplates = SUITS.map(() => [] as string[]);
  const stripTemplates: string[] = Array.from({ length: CARD_COUNT });
  let cardAspectRatio = 0;
  const directory = resolve(sourceRoot ?? "", entry.directory);

  for (const card of sortedDeck()) {
    const token = cardCode(card);
    const image = decodePng(join(directory, `${token}.png`));
    const aspect = image.height / image.width;
    if (cardAspectRatio === 0) {
      cardAspectRatio = aspect;
    } else if (Math.abs(cardAspectRatio - aspect) > 0.001) {
      throw new Error(
        `Card ${token} in ${entry.id} uses an inconsistent aspect ratio.`,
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
    cardAspectRatio,
    layout: CARD_FACE_DESCRIPTOR_LAYOUT,
    suitIsRed: SUITS.map((_, suit) => suit === 1 || suit === 2),
    rankTemplates,
    suitTemplates,
    stripTemplates,
  };
}

function main(): void {
  const configPath = resolve(process.argv[2] ?? DEFAULT_CONFIG);
  const outputPath = resolve(process.argv[3] ?? DEFAULT_OUTPUT);
  const config = JSON.parse(
    readFileSync(configPath, "utf8"),
  ) as CardFaceProfileConfig;
  const output: CardFaceProfileData = {
    schemaVersion: 2,
    encoding: CARD_FACE_PROFILE_ENCODING,
    quantizationScale: CARD_FACE_PROFILE_QUANTIZATION_SCALE,
    defaultProfileId: config.defaultProfileId,
    profiles: config.profiles.map((entry) =>
      buildProfile(entry, config.sourceRoot),
    ),
  };
  validateCardFaceProfileData(output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  const descriptorBytes = output.profiles.reduce(
    (total, profile) =>
      total +
      profile.rankTemplates.flat().reduce((sum, value) => sum + value.length, 0) +
      profile.suitTemplates
        .flat()
        .reduce((sum, value) => sum + value.length, 0) +
      profile.stripTemplates.reduce((sum, value) => sum + value.length, 0),
    0,
  );
  process.stdout.write(
    `Wrote ${output.profiles.length} profile(s), ${CARD_COUNT} cards each, ${descriptorBytes} encoded descriptor characters to ${outputPath}.\n`,
  );
}

main();
