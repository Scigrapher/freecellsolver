export type ImageSourceProfileId =
  | "microsoft-solitaire-desktop"
  | "microsoft-solitaire-ios-portrait"
  | "microsoft-solitaire-ios-landscape"
  | "solitaired"
  | "freecell-game"
  | "generic";

export type ImageSourceOrientation =
  | "desktop"
  | "portrait"
  | "landscape"
  | "unknown";

export type ImageSourceTheme = "green" | "purple" | "dark" | "neutral";

export type TopCellLayout =
  | "above-tableau"
  | "ios-portrait-row"
  | "ios-landscape-columns";

export interface SourceProfileLayoutHint {
  cardWidthRatio: number;
  columnPitchRatio: number;
  columnStartRatio: number;
  tableauTopRatio: number;
  cardAspectRatio: number;
  stackStepRatio: number;
  compactColumns: boolean;
  topCellLayout: TopCellLayout;
  topCellTopRatio: number;
  topCellHeightRatio: number;
  topCellStepRatio: number;
  foundationsFirst: boolean;
  foundationOrder: readonly number[];
  templatePrefixes: readonly string[];
}

export interface ImageSourceProfile {
  id: ImageSourceProfileId;
  label: string;
  appName: string;
  orientation: ImageSourceOrientation;
  layout: SourceProfileLayoutHint | null;
}

export interface ImageSourceSignals {
  width: number;
  height: number;
  headerText: string;
  theme: ImageSourceTheme;
  greenBackground: boolean;
}

export type SourceProfileDetectionMethod =
  | "header"
  | "theme-and-aspect"
  | "fallback";

export interface SourceProfileMatch {
  profile: ImageSourceProfile;
  confidence: number;
  method: SourceProfileDetectionMethod;
  reason: string;
}

export interface ObservedColumnGeometry {
  left: number;
  width: number;
}

const MICROSOFT_FOUNDATION_ORDER = [2, 0, 1, 3] as const;
const SOLITAIRE_FOUNDATION_ORDER = [0, 1, 2, 3] as const;

const MICROSOFT_DESKTOP_TEMPLATES = ["opaque", "dark"] as const;
const MICROSOFT_IOS_TEMPLATES = ["ios"] as const;
const SOLITAIRE_TEMPLATES = [
  "solitaired",
  "solitairedMid133459",
  "solitairedMid133640",
  "top133459",
  "top133640",
] as const;
const FREECELL_GAME_TEMPLATES = ["freecellGame"] as const;

export const IMAGE_SOURCE_PROFILES: Record<
  ImageSourceProfileId,
  ImageSourceProfile
> = {
  "microsoft-solitaire-desktop": {
    id: "microsoft-solitaire-desktop",
    label: "Microsoft Solitaire desktop",
    appName: "Microsoft Solitaire Collection FreeCell",
    orientation: "desktop",
    layout: {
      cardWidthRatio: 0.078,
      columnPitchRatio: 0.104,
      columnStartRatio: 0.083,
      tableauTopRatio: 0.315,
      cardAspectRatio: 1.4,
      stackStepRatio: 0.395,
      compactColumns: false,
      topCellLayout: "above-tableau",
      topCellTopRatio: 0.069,
      topCellHeightRatio: 0.113,
      topCellStepRatio: 0,
      foundationsFirst: false,
      foundationOrder: MICROSOFT_FOUNDATION_ORDER,
      templatePrefixes: MICROSOFT_DESKTOP_TEMPLATES,
    },
  },
  "microsoft-solitaire-ios-portrait": {
    id: "microsoft-solitaire-ios-portrait",
    label: "Microsoft Solitaire iOS (portrait)",
    appName: "Microsoft Solitaire Collection FreeCell",
    orientation: "portrait",
    layout: {
      cardWidthRatio: 0.108,
      columnPitchRatio: 0.122,
      columnStartRatio: 0.018,
      tableauTopRatio: 0.217,
      cardAspectRatio: 1.4,
      stackStepRatio: 0.5,
      compactColumns: true,
      topCellLayout: "ios-portrait-row",
      topCellTopRatio: 0.103,
      topCellHeightRatio: 0.069,
      topCellStepRatio: 0,
      foundationsFirst: true,
      foundationOrder: MICROSOFT_FOUNDATION_ORDER,
      templatePrefixes: MICROSOFT_IOS_TEMPLATES,
    },
  },
  "microsoft-solitaire-ios-landscape": {
    id: "microsoft-solitaire-ios-landscape",
    label: "Microsoft Solitaire iOS (landscape)",
    appName: "Microsoft Solitaire Collection FreeCell",
    orientation: "landscape",
    layout: {
      cardWidthRatio: 0.054,
      columnPitchRatio: 0.06,
      columnStartRatio: 0.264,
      tableauTopRatio: 0.108,
      cardAspectRatio: 1.4,
      stackStepRatio: 0.5,
      compactColumns: true,
      topCellLayout: "ios-landscape-columns",
      topCellTopRatio: 0.091,
      topCellHeightRatio: 0.09,
      topCellStepRatio: 0.09,
      foundationsFirst: true,
      foundationOrder: MICROSOFT_FOUNDATION_ORDER,
      templatePrefixes: MICROSOFT_IOS_TEMPLATES,
    },
  },
  solitaired: {
    id: "solitaired",
    label: "Solitaired",
    appName: "Solitaired FreeCell",
    orientation: "desktop",
    layout: {
      cardWidthRatio: 0.085,
      columnPitchRatio: 0.093,
      columnStartRatio: 0.028,
      tableauTopRatio: 0.372,
      cardAspectRatio: 1.4,
      stackStepRatio: 0.23,
      compactColumns: true,
      topCellLayout: "above-tableau",
      topCellTopRatio: 0.076,
      topCellHeightRatio: 0.142,
      topCellStepRatio: 0,
      foundationsFirst: false,
      foundationOrder: SOLITAIRE_FOUNDATION_ORDER,
      templatePrefixes: SOLITAIRE_TEMPLATES,
    },
  },
  "freecell-game": {
    id: "freecell-game",
    label: "Freecell.game",
    appName: "Freecell.game FreeCell",
    orientation: "desktop",
    layout: {
      cardWidthRatio: 0.055,
      columnPitchRatio: 0.055,
      columnStartRatio: 0.214,
      tableauTopRatio: 0.203,
      cardAspectRatio: 1.4,
      stackStepRatio: 0.33,
      compactColumns: true,
      topCellLayout: "above-tableau",
      topCellTopRatio: 0.083,
      topCellHeightRatio: 0.076,
      topCellStepRatio: 0,
      foundationsFirst: false,
      foundationOrder: SOLITAIRE_FOUNDATION_ORDER,
      templatePrefixes: FREECELL_GAME_TEMPLATES,
    },
  },
  generic: {
    id: "generic",
    label: "Generic FreeCell layout",
    appName: "FreeCell",
    orientation: "unknown",
    layout: null,
  },
};

function normalizedHeader(headerText: string): string {
  return headerText
    .replace(/[|_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function mobileHeaderCue(header: string): boolean {
  return /\b(?:easy|game|deal|0\s*xp|undo|solver|hint)\b/.test(header);
}

function match(
  profile: ImageSourceProfile,
  confidence: number,
  method: SourceProfileDetectionMethod,
  reason: string,
): SourceProfileMatch {
  return { profile, confidence, method, reason };
}

export function detectImageSourceProfile(
  signals: ImageSourceSignals,
): SourceProfileMatch {
  const header = normalizedHeader(signals.headerText);
  const aspect = signals.width / Math.max(1, signals.height);

  if (/\bsolitaired(?:\.com)?\b/.test(header)) {
    return match(
      IMAGE_SOURCE_PROFILES.solitaired,
      0.99,
      "header",
      "The game header identifies Solitaired.",
    );
  }

  if (/\bfreecell[ ._-]?game\b/.test(header)) {
    return match(
      IMAGE_SOURCE_PROFILES["freecell-game"],
      0.98,
      "header",
      "The game header identifies Freecell.game.",
    );
  }

  if (
    /solitaire\s*&\s*casual\s*games/.test(header) ||
    /microsoft\s+solitaire\s+collection/.test(header)
  ) {
    return match(
      IMAGE_SOURCE_PROFILES["microsoft-solitaire-desktop"],
      0.99,
      "header",
      "The game header identifies Microsoft Solitaire Collection.",
    );
  }

  if (signals.theme === "purple" && aspect >= 1.25 && aspect <= 2.1) {
    return match(
      IMAGE_SOURCE_PROFILES["freecell-game"],
      0.8,
      "theme-and-aspect",
      "The purple tabletop theme matches Freecell.game.",
    );
  }

  if (
    aspect > 1.15 &&
    aspect < 1.85 &&
    (signals.greenBackground || signals.theme === "green") &&
    /\b(?:menu|back)\b/.test(header) &&
    mobileHeaderCue(header)
  ) {
    return match(
      IMAGE_SOURCE_PROFILES["microsoft-solitaire-desktop"],
      0.82,
      "theme-and-aspect",
      "The green desktop tabletop and game toolbar match Microsoft Solitaire desktop.",
    );
  }

  if (
    aspect >= 0.82 &&
    aspect <= 1.22 &&
    (signals.greenBackground || signals.theme === "green") &&
    mobileHeaderCue(header)
  ) {
    return match(
      IMAGE_SOURCE_PROFILES["microsoft-solitaire-desktop"],
      0.74,
      "theme-and-aspect",
      "The compact green tabletop and game toolbar match Microsoft Solitaire desktop.",
    );
  }

  if (
    (aspect <= 1 / 1.75 || aspect >= 1.75) &&
    (mobileHeaderCue(header) ||
      ((signals.greenBackground || signals.theme === "dark") &&
        /microsoft|casual games|freecell/.test(header)))
  ) {
    const profile =
      aspect < 1
        ? IMAGE_SOURCE_PROFILES["microsoft-solitaire-ios-portrait"]
        : IMAGE_SOURCE_PROFILES["microsoft-solitaire-ios-landscape"];
    return match(
      profile,
      0.88,
      "theme-and-aspect",
      `The wide mobile screen ratio and tabletop theme match Microsoft Solitaire iOS ${profile.orientation}.`,
    );
  }

  return match(
    IMAGE_SOURCE_PROFILES.generic,
    0.25,
    "fallback",
    "No known app signature matched; using the generic layout detector.",
  );
}

export function profileColumnLattice(
  profile: ImageSourceProfile,
  imageWidth: number,
  observedColumns: readonly ObservedColumnGeometry[],
): Array<{ left: number; width: number; score: number }> | null {
  const layout = profile.layout;
  if (!layout || observedColumns.length === 0) {
    return null;
  }

  const profilePitch = imageWidth * layout.columnPitchRatio;
  const profileCardWidth = imageWidth * layout.cardWidthRatio;
  const anchor = imageWidth * layout.columnStartRatio;
  if (profilePitch <= 0 || profileCardWidth <= 0) {
    return null;
  }

  const measuredWidths = observedColumns
    .map((column) => column.width)
    .sort((left, right) => left - right);
  const cardWidth =
    measuredWidths[Math.floor(measuredWidths.length / 2)] ?? profileCardWidth;
  const pitchCandidates: number[] = [];
  for (let first = 0; first < observedColumns.length; first += 1) {
    for (let second = first + 1; second < observedColumns.length; second += 1) {
      const distance = Math.abs(
        observedColumns[second].left - observedColumns[first].left,
      );
      for (let slotsApart = 1; slotsApart <= 4; slotsApart += 1) {
        const candidate = distance / slotsApart;
        if (
          candidate >= profilePitch * 0.65 &&
          candidate <= profilePitch * 1.45
        ) {
          pitchCandidates.push(candidate);
        }
      }
    }
  }
  const sortedPitches = pitchCandidates.sort((left, right) => left - right);
  const pitch =
    sortedPitches[Math.floor(sortedPitches.length / 2)] ?? profilePitch;
  const candidateBases: number[] = [];
  for (const observed of observedColumns) {
    for (let slot = 0; slot < 8; slot += 1) {
      candidateBases.push(observed.left - slot * pitch);
    }
  }

  let bestBase = candidateBases[0] ?? 0;
  let bestResidual = Number.POSITIVE_INFINITY;
  for (const base of candidateBases) {
    let residual = 0;
    for (const observed of observedColumns) {
      const slot = Math.max(
        0,
        Math.min(7, Math.round((observed.left - base) / pitch)),
      );
      residual += Math.abs(observed.left - (base + slot * pitch));
    }
    const score = residual + Math.abs(base - anchor) * 0.08;
    if (score < bestResidual) {
      bestResidual = score;
      bestBase = base;
    }
  }

  const averageResidual = bestResidual / observedColumns.length;
  if (averageResidual > Math.max(cardWidth, profileCardWidth) * 0.55) {
    return null;
  }

  return Array.from({ length: 8 }, (_, slot) => {
    const left = bestBase + slot * pitch;
    const observed = observedColumns
      .map((column) => ({
        column,
        distance: Math.abs(column.left - left),
      }))
      .sort((a, b) => a.distance - b.distance)[0];
    const matched =
      observed !== undefined &&
      observed.distance <= Math.max(cardWidth, profileCardWidth) * 0.55;
    return {
      left,
      width: cardWidth,
      score: matched ? 1 : 0,
    };
  });
}
