import { CARD_COUNT, RANK_LABELS, SUITS } from "../solver/cards";

export const CARD_FACE_PROFILE_ENCODING = "int8-base64/v2";
export const CARD_FACE_PROFILE_QUANTIZATION_SCALE = 16;
export type CardFaceProfilePlatform = "uwp" | "ios";
export type CardFaceProfileSize = "large" | "small";

export interface CardFaceProfileLayout {
  rankSize: number;
  suitSize: number;
  stripWidth: number;
  stripHeight: number;
  cardAspectRatio: number;
  maximumVisibleRatio: number;
  minimumVisibleRatio: number;
  rank: {
    left: number;
    right: number;
    top: number;
    maximumBottom: number;
    visibleScale: number;
  };
  suit: {
    left: number;
    right: number;
    top: number;
    maximumBottom: number;
    visibleScale: number;
  };
  strip: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
}

export interface EncodedCardFaceProfile {
  id: string;
  label: string;
  platform?: CardFaceProfilePlatform;
  size?: CardFaceProfileSize;
  cardAspectRatio: number;
  layout: CardFaceProfileLayout;
  suitIsRed: boolean[];
  rankTemplates: string[][];
  suitTemplates: string[][];
  stripTemplates: string[];
}

export interface CardFaceProfileData {
  schemaVersion: 2;
  encoding: typeof CARD_FACE_PROFILE_ENCODING;
  quantizationScale: number;
  defaultProfileId: string;
  profiles: EncodedCardFaceProfile[];
}

export interface CardFaceProfile {
  id: string;
  label: string;
  platform?: CardFaceProfilePlatform;
  size?: CardFaceProfileSize;
  cardAspectRatio: number;
  layout: CardFaceProfileLayout;
  suitIsRed: readonly boolean[];
  rankTemplates: readonly (readonly Float32Array[])[];
  suitTemplates: readonly (readonly Float32Array[])[];
  stripTemplates: readonly Float32Array[];
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Uint8Array(128).fill(255);
for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(index)] = index;
}

function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const combined = (first << 16) | (second << 8) | third;
    output += BASE64_ALPHABET[(combined >>> 18) & 63];
    output += BASE64_ALPHABET[(combined >>> 12) & 63];
    output +=
      index + 1 < bytes.length
        ? BASE64_ALPHABET[(combined >>> 6) & 63]
        : "=";
    output +=
      index + 2 < bytes.length ? BASE64_ALPHABET[combined & 63] : "=";
  }
  return output;
}

function decodeBase64(value: string): Uint8Array {
  let padding = 0;
  if (value.endsWith("==")) {
    padding = 2;
  } else if (value.endsWith("=")) {
    padding = 1;
  }
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let outputOffset = 0;
  let buffer = 0;
  let bits = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charCodeAt(index);
    if (character === 61) {
      break;
    }
    const decoded = BASE64_LOOKUP[character];
    if (decoded === 255) {
      throw new Error("Invalid base64 descriptor data.");
    }
    buffer = (buffer << 6) | decoded;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[outputOffset++] = (buffer >>> bits) & 255;
    }
  }
  if (outputOffset !== output.length) {
    throw new Error("Truncated base64 descriptor data.");
  }
  return output;
}

export function encodeQuantizedDescriptor(
  values: Float32Array,
  scale = CARD_FACE_PROFILE_QUANTIZATION_SCALE,
): string {
  const bytes = new Uint8Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const quantized = Math.max(
      -127,
      Math.min(127, Math.round(values[index] * scale)),
    );
    bytes[index] = quantized & 255;
  }
  return encodeBase64(bytes);
}

export function decodeQuantizedDescriptor(
  value: string,
  expectedLength: number,
  scale = CARD_FACE_PROFILE_QUANTIZATION_SCALE,
): Float32Array {
  const bytes = decodeBase64(value);
  if (bytes.length !== expectedLength) {
    throw new Error(
      `Card-face descriptor has ${bytes.length} values; expected ${expectedLength}.`,
    );
  }
  const output = new Float32Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    output[index] = ((bytes[index] << 24) >> 24) / scale;
  }
  return output;
}

export function validateCardFaceProfileData(
  data: CardFaceProfileData,
): void {
  if (data.schemaVersion !== 2) {
    throw new Error(`Unsupported card-face profile schema ${data.schemaVersion}.`);
  }
  if (data.encoding !== CARD_FACE_PROFILE_ENCODING) {
    throw new Error(`Unsupported card-face profile encoding ${data.encoding}.`);
  }
  if (
    !Number.isFinite(data.quantizationScale) ||
    data.quantizationScale <= 0
  ) {
    throw new Error("Card-face profile quantization scale must be positive.");
  }
  if (data.profiles.length === 0) {
    throw new Error("No card-face profiles are available.");
  }
  const profileIds = new Set<string>();
  for (const profile of data.profiles) {
    if (!profile.id || profileIds.has(profile.id)) {
      throw new Error(`Duplicate or empty card-face profile id "${profile.id}".`);
    }
    profileIds.add(profile.id);
    if (
      profile.platform !== undefined &&
      profile.platform !== "uwp" &&
      profile.platform !== "ios"
    ) {
      throw new Error(`Profile ${profile.id} has an invalid platform.`);
    }
    if (
      profile.size !== undefined &&
      profile.size !== "large" &&
      profile.size !== "small"
    ) {
      throw new Error(`Profile ${profile.id} has an invalid size.`);
    }
    validateLayout(profile);
    if (profile.suitIsRed.length !== SUITS.length) {
      throw new Error(`Profile ${profile.id} has an invalid suit color table.`);
    }
    if (profile.rankTemplates.length !== RANK_LABELS.length) {
      throw new Error(`Profile ${profile.id} must describe all ranks.`);
    }
    if (profile.suitTemplates.length !== SUITS.length) {
      throw new Error(`Profile ${profile.id} must describe all suits.`);
    }
    if (profile.stripTemplates.length !== CARD_COUNT) {
      throw new Error(`Profile ${profile.id} must describe all 52 cards.`);
    }
  }
  if (!profileIds.has(data.defaultProfileId)) {
    throw new Error("The default card-face profile is missing.");
  }
}

function validateLayout(profile: EncodedCardFaceProfile): void {
  const { layout } = profile;
  for (const [name, value] of Object.entries({
    rankSize: layout.rankSize,
    suitSize: layout.suitSize,
    stripWidth: layout.stripWidth,
    stripHeight: layout.stripHeight,
  })) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Profile ${profile.id} has an invalid ${name}.`);
    }
  }
  if (
    !Number.isFinite(profile.cardAspectRatio) ||
    profile.cardAspectRatio <= 0
  ) {
    throw new Error(`Profile ${profile.id} has an invalid card aspect ratio.`);
  }
}
