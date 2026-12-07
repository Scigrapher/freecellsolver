import { CARD_COUNT, RANK_LABELS, SUITS } from "../solver/cards";
import profileData from "./profiles/ms-themes.profile.json";
import {
  CARD_FACE_PROFILE_ENCODING,
  CARD_FACE_PROFILE_QUANTIZATION_SCALE,
  decodeQuantizedDescriptor,
  validateCardFaceProfileData,
  type CardFaceProfile,
  type CardFaceProfileData,
  type CardFaceProfilePlatform,
  type CardFaceProfileSize,
  type EncodedCardFaceProfile,
} from "./card-face-profile";

const data = profileData as unknown as CardFaceProfileData;
validateCardFaceProfileData(data);

if (data.encoding !== CARD_FACE_PROFILE_ENCODING) {
  throw new Error("The generated card-face profile encoding is unsupported.");
}

export const DEFAULT_CARD_FACE_PROFILE_ID = data.defaultProfileId;

export interface CardFaceProfileSummary {
  id: string;
  label: string;
  platform?: CardFaceProfilePlatform;
  size?: CardFaceProfileSize;
  cardCount: number;
}

export const CARD_FACE_PROFILE_SUMMARIES: readonly CardFaceProfileSummary[] =
  data.profiles.map((profile) => ({
    id: profile.id,
    label: profile.label,
    platform: profile.platform,
    size: profile.size,
    cardCount: profile.stripTemplates.length,
  }));

const profileCache = new Map<string, CardFaceProfile>();

export function getCardFaceProfile(
  id = DEFAULT_CARD_FACE_PROFILE_ID,
): CardFaceProfile {
  const cached = profileCache.get(id);
  if (cached) {
    return cached;
  }
  const encoded = data.profiles.find((profile) => profile.id === id);
  if (!encoded) {
    throw new Error(`Unknown card-face profile "${id}".`);
  }
  const decoded = decodeProfile(encoded, data.quantizationScale);
  profileCache.set(id, decoded);
  return decoded;
}

export function getAllCardFaceProfiles(): readonly CardFaceProfile[] {
  return data.profiles.map((profile) => getCardFaceProfile(profile.id));
}

export function getCardFaceProfilesForBoardSize(
  size: CardFaceProfileSize,
): readonly CardFaceProfile[] {
  const profiles = data.profiles
    .filter((profile) => (profile.size ?? "large") === size)
    .map((profile) => getCardFaceProfile(profile.id));
  return profiles.length > 0 ? profiles : getAllCardFaceProfiles();
}

export function getCardFaceProfilesForPlatformAndSize(
  platform: CardFaceProfilePlatform,
  size: CardFaceProfileSize,
): readonly CardFaceProfile[] {
  const profiles = data.profiles
    .filter(
      (profile) =>
        profile.platform === platform &&
        (profile.size ?? "large") === size,
    )
    .map((profile) => getCardFaceProfile(profile.id));
  return profiles.length > 0 ? profiles : getAllCardFaceProfiles();
}

/**
 * An explicit id forces one profile. Omitting it keeps theme
 * auto-detection enabled across every bundled Microsoft Solitaire face.
 */
export function resolveCardFaceProfiles(
  id?: string,
): readonly CardFaceProfile[] {
  return id ? [getCardFaceProfile(id)] : getAllCardFaceProfiles();
}

function decodeProfile(
  profile: EncodedCardFaceProfile,
  scale: number,
): CardFaceProfile {
  const rankLength = profile.layout.rankSize * profile.layout.rankSize * 2;
  const suitLength = profile.layout.suitSize * profile.layout.suitSize;
  const stripLength =
    profile.layout.stripWidth * profile.layout.stripHeight * 2;
  return {
    id: profile.id,
    label: profile.label,
    platform: profile.platform,
    size: profile.size,
    cardAspectRatio: profile.cardAspectRatio,
    layout: profile.layout,
    suitIsRed: [...profile.suitIsRed],
    rankTemplates: profile.rankTemplates.map((templates) =>
      templates.map((template) =>
        decodeQuantizedDescriptor(template, rankLength, scale),
      ),
    ),
    suitTemplates: profile.suitTemplates.map((templates) =>
      templates.map((template) =>
        decodeQuantizedDescriptor(template, suitLength, scale),
      ),
    ),
    stripTemplates: profile.stripTemplates.map((template) =>
      decodeQuantizedDescriptor(template, stripLength, scale),
    ),
  };
}

export function assertGeneratedProfileCoverage(): void {
  for (const profile of getAllCardFaceProfiles()) {
    if (profile.stripTemplates.length !== CARD_COUNT) {
      throw new Error(`Profile "${profile.id}" does not cover all cards.`);
    }
    if (profile.rankTemplates.length !== RANK_LABELS.length) {
      throw new Error(`Profile "${profile.id}" does not cover all ranks.`);
    }
    if (profile.suitTemplates.length !== SUITS.length) {
      throw new Error(`Profile "${profile.id}" does not cover all suits.`);
    }
    if (
      profile.rankTemplates.some((templates) => templates.length === 0) ||
      profile.suitTemplates.some((templates) => templates.length === 0) ||
      profile.stripTemplates.some((template) => template.length === 0)
    ) {
      throw new Error(`Profile "${profile.id}" contains an empty template.`);
    }
  }
}

export { CARD_FACE_PROFILE_QUANTIZATION_SCALE };
