import { CARD_COUNT } from "../solver/cards";

export const RECOGNITION_TEMPLATE_SCHEMA_VERSION =
  "freecell-recognition-templates/v1" as const;

export interface BoardGeometryTemplate {
  columns: {
    count: number;
    startRatio: number;
    pitchRatio: number;
    widthRatio: number;
    /** Exact left edge of each column, relative to the image width. */
    leftRatios?: number[];
  };
  topRow: {
    topRatio: number;
    cardHeightRatio: number;
  };
  tableau: {
    topRatio: number;
    cardAspect: number;
    stackStepRatio: number;
  };
}

export interface AppearanceSignature {
  felt: [number, number, number];
  cardBackgroundLuma: number;
  darkCards: boolean;
  borderContrast: number;
}

export interface RecognitionTemplate {
  id: string;
  label: string;
  sourceImage: string;
  aspect: number;
  cardWidthRatio: number;
  geometry: BoardGeometryTemplate;
  appearance: AppearanceSignature;
  referenceWidth: number;
  referenceHeight: number;
  /** Card code -> starting offset in `referenceData` (in int8 samples). */
  referenceOffsets: Record<string, number>;
  /** Base64 of an Int8Array holding every reference vector back to back. */
  referenceData: string;
}

export interface RecognitionTemplateFile {
  schemaVersion: typeof RECOGNITION_TEMPLATE_SCHEMA_VERSION;
  referenceWidth: number;
  referenceHeight: number;
  templates: RecognitionTemplate[];
}

export interface DecodedTemplate extends RecognitionTemplate {
  references: Map<string, Float32Array>;
}

export interface DecodedTemplateFile {
  referenceWidth: number;
  referenceHeight: number;
  templates: DecodedTemplate[];
}

export function decodeBase64Int8(base64: string): Int8Array {
  const binary = atob(base64);
  const bytes = new Int8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index) << 24 >> 24;
  }
  return bytes;
}

export function templateIdForCard(code: string): string {
  return code;
}

export function parseRecognitionTemplateFile(
  value: unknown,
): RecognitionTemplateFile {
  if (!isRecord(value)) {
    throw new Error("The recognition template file must be an object.");
  }
  if (value.schemaVersion !== RECOGNITION_TEMPLATE_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported recognition template schema; expected ${RECOGNITION_TEMPLATE_SCHEMA_VERSION}.`,
    );
  }
  const referenceWidth = value.referenceWidth as number;
  const referenceHeight = value.referenceHeight as number;
  if (
    !Number.isInteger(referenceWidth) ||
    referenceWidth < 8 ||
    !Number.isInteger(referenceHeight) ||
    referenceHeight < 8
  ) {
    throw new Error("Recognition templates need a positive reference size.");
  }
  if (!Array.isArray(value.templates) || value.templates.length === 0) {
    throw new Error("The recognition template file has no templates.");
  }
  const templates = value.templates.map((entry, index) =>
    parseTemplate(entry, index, referenceWidth, referenceHeight),
  );
  return {
    schemaVersion: RECOGNITION_TEMPLATE_SCHEMA_VERSION,
    referenceWidth,
    referenceHeight,
    templates,
  };
}

export function decodeRecognitionTemplateFile(
  value: unknown,
): DecodedTemplateFile {
  const file = parseRecognitionTemplateFile(value);
  return {
    referenceWidth: file.referenceWidth,
    referenceHeight: file.referenceHeight,
    templates: file.templates as unknown as DecodedTemplate[],
  };
}

function parseTemplate(
  value: unknown,
  index: number,
  referenceWidth: number,
  referenceHeight: number,
): RecognitionTemplate {
  if (!isRecord(value)) {
    throw new Error(`templates[${index}] must be an object.`);
  }
  const id = value.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error(`templates[${index}].id must be a non-empty string.`);
  }
  if (typeof value.referenceData !== "string") {
    throw new Error(`templates[${index}].referenceData must be a base64 string.`);
  }
  if (!isRecord(value.referenceOffsets)) {
    throw new Error(`templates[${index}].referenceOffsets must be an object.`);
  }
  const sampleCount = referenceWidth * referenceHeight;
  const expectedSamples = CARD_COUNT * sampleCount;
  const bytes = decodeBase64Int8(value.referenceData);
  if (bytes.length !== expectedSamples) {
    throw new Error(
      `templates[${index}] holds ${bytes.length} reference samples; expected ${expectedSamples}.`,
    );
  }
  const references = new Map<string, Float32Array>();
  for (const [code, rawOffset] of Object.entries(value.referenceOffsets)) {
    const offset = rawOffset as number;
    if (!Number.isInteger(offset) || offset < 0 || offset + sampleCount > bytes.length) {
      throw new Error(
        `templates[${index}].referenceOffsets[${code}] is out of range.`,
      );
    }
    const vector = new Float32Array(sampleCount);
    for (let sample = 0; sample < sampleCount; sample += 1) {
      vector[sample] = bytes[offset + sample] / 127;
    }
    references.set(code, vector);
  }
  const geometry = value.geometry;
  if (!isRecord(geometry)) {
    throw new Error(`templates[${index}].geometry must be an object.`);
  }
  const appearance = value.appearance;
  if (!isRecord(appearance)) {
    throw new Error(`templates[${index}].appearance must be an object.`);
  }
  return {
    id,
    label: typeof value.label === "string" ? value.label : id,
    sourceImage: typeof value.sourceImage === "string" ? value.sourceImage : "",
    aspect: typeof value.aspect === "number" ? value.aspect : 1,
    cardWidthRatio:
      typeof value.cardWidthRatio === "number" ? value.cardWidthRatio : 0.076,
    geometry: geometry as unknown as BoardGeometryTemplate,
    appearance: appearance as unknown as AppearanceSignature,
    referenceWidth,
    referenceHeight,
    referenceOffsets: value.referenceOffsets as Record<string, number>,
    referenceData: value.referenceData,
    references,
  } as DecodedTemplate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
