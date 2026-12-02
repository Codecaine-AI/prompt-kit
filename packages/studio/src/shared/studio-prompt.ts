import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { Schema } from "effect";

/**
 * The shapes the studio API sends to the page. The server builds them, and
 * the page decodes them where the response enters (catalog.ts). This file
 * has no server import, so the page bundle can load it.
 */

export const StudioPrompt = Schema.Struct({
  /** `<projectId>/<promptId>`: the page route and the lookup key. */
  key: Schema.mutableKey(Schema.String),
  projectId: Schema.mutableKey(Schema.String),
  projectName: Schema.mutableKey(Schema.String),
  /** Absolute project root: the annotation routes' `root` parameter. */
  root: Schema.mutableKey(Schema.String),
  id: Schema.mutableKey(Schema.String),
  title: Schema.mutableKey(Schema.String),
  promptPath: Schema.mutableKey(Schema.String),
  declaredVariables: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
});
export type StudioPrompt = typeof StudioPrompt.Type;

/** prompt-kit-server's store validates the document before the API sends it, so the page checks only for an object. */
const PromptDocumentValue = Schema.declare(
  (input: unknown): input is PromptDocument => typeof input === "object" && input !== null && !Array.isArray(input),
);

const { declaredVariables: _declaredVariables, ...promptFields } = StudioPrompt.fields;

export const StudioPromptDetail = Schema.Struct({
  ...promptFields,
  declaredVariables: Schema.mutableKey(Schema.optional(Schema.mutable(Schema.Array(Schema.String)))),
  document: Schema.mutableKey(PromptDocumentValue),
  hash: Schema.mutableKey(Schema.String),
});
export type StudioPromptDetail = typeof StudioPromptDetail.Type;

export const StudioCatalog = Schema.Struct({
  workspace: Schema.String,
  prompts: Schema.mutable(Schema.Array(StudioPrompt)),
});
export type StudioCatalog = typeof StudioCatalog.Type;
