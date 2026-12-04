import type { Candidate, PositionSpec } from "./template-recognizer";

export interface TemplateAnalyzeRequest {
  type: "analyze";
  file: File;
  templateUrl: string;
}

export interface TemplateMatchRequest {
  type: "match";
  templateUrl: string;
  templateId: string;
  vectors: Float32Array[][];
}

export type TemplateWorkerRequest =
  | TemplateAnalyzeRequest
  | TemplateMatchRequest;

export interface TemplateAnalyzeResult {
  width: number;
  height: number;
  templateId: string;
  templateLabel: string;
  templateConfidence: number;
  specs: PositionSpec[];
  vectors: Float32Array[][];
}

export type TemplateWorkerResponse =
  | { type: "analyze"; ok: true; result: TemplateAnalyzeResult }
  | { type: "analyze"; ok: false; error: string }
  | { type: "match"; ok: true; candidates: Candidate[][] }
  | { type: "match"; ok: false; error: string };
