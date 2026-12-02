import { Schema } from "effect"

export const PROMPT_KIT_SCHEMA_VERSION = "prompt-kit/v1" as const;

export type PromptKitSchemaVersion = typeof PROMPT_KIT_SCHEMA_VERSION;

// Port note (S-ALIAS): PromptArchetype stays a TypeScript type: `string & {}` keeps editor completion of the two known values on an open string, which no Schema type gives.
export type PromptArchetype = "singleOutput" | "workflow" | (string & {});

export const PromptMetadata = Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))
export type PromptMetadata = typeof PromptMetadata.Type

export const PromptNodeBase = Schema.Struct({
  id: Schema.mutableKey(Schema.optional(Schema.String)),
  metadata: Schema.mutableKey(Schema.optional(PromptMetadata))
})
export type PromptNodeBase = typeof PromptNodeBase.Type

// Port note (S-STRUCT): PromptDocument stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface PromptDocument {
  kind: "prompt";
  schemaVersion: PromptKitSchemaVersion;
  id: string;
  title?: string | undefined;
  description?: string | undefined;
  archetype?: PromptArchetype | undefined;
  nodes: PromptBlockNode[];
  metadata?: PromptMetadata | undefined;
}

// Port note (S-STRUCT): PromptDocumentInput stays a TypeScript type: an in-process argument type of definePrompt, not data that crosses a boundary, so no Schema decodes it.
export interface PromptDocumentInput {
  id: string;
  title?: string | undefined;
  description?: string | undefined;
  archetype?: PromptArchetype | undefined;
  nodes?: PromptBlockNode[] | undefined;
  metadata?: PromptMetadata | undefined;
  schemaVersion?: PromptKitSchemaVersion | undefined;
}

// Port note (S-STRUCT): SectionNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface SectionNode extends PromptNodeBase {
  type: "section";
  tag: string;
  title?: string | undefined;
  attrs?: Record<string, string | number | boolean | null | undefined> | undefined;
  children: PromptBlockNode[];
}

// Port note (S-STRUCT): ParagraphNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface ParagraphNode extends PromptNodeBase {
  type: "paragraph";
  content: PromptInline[];
}

// Port note (S-STRUCT): BulletListNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface BulletListNode extends PromptNodeBase {
  type: "bulletList";
  items: ListItemNode[];
}

// Port note (S-STRUCT): OrderedListNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface OrderedListNode extends PromptNodeBase {
  type: "orderedList";
  items: ListItemNode[];
  start?: number | undefined;
}

// Port note (S-STRUCT): ListItemNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface ListItemNode extends PromptNodeBase {
  type: "listItem";
  content: PromptInline[];
  children?: PromptBlockNode[] | undefined;
}

// Port note (S-STRUCT): FieldNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface FieldNode extends PromptNodeBase {
  type: "field";
  label: string;
  value: PromptInline[];
  children?: PromptBlockNode[] | undefined;
}

export const CodeBlockNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("codeBlock")),
  language: Schema.mutableKey(Schema.optional(Schema.String)),
  code: Schema.mutableKey(Schema.String)
})
export type CodeBlockNode = typeof CodeBlockNode.Type

// Port note (S-STRUCT): ExampleNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface ExampleNode extends PromptNodeBase {
  type: "example";
  title?: string | undefined;
  children: PromptBlockNode[];
}

export const RawNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("raw")),
  value: Schema.mutableKey(Schema.String)
})
export type RawNode = typeof RawNode.Type

// Port note (S-STRUCT): ContextUsageNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface ContextUsageNode extends PromptNodeBase {
  type: "contextUsage";
  contextId: string;
  tag?: string | undefined;
  instructions: PromptBlockNode[];
}

// Port note (S-STRUCT): VariableReferenceNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export interface VariableReferenceNode extends PromptNodeBase {
  type: "variable";
  name: string;
  fallback?: PromptInline[] | undefined;
}

export const ReferenceNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("reference")),
  kind: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.String)
})
export type ReferenceNode = typeof ReferenceNode.Type

// Port note (S-ALIAS): PromptInline stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export type PromptInline = string | VariableReferenceNode | ReferenceNode;

// Port note (S-ALIAS): PromptListNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export type PromptListNode = BulletListNode | OrderedListNode;

// Port note (S-ALIAS): PromptBlockNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export type PromptBlockNode =
  | SectionNode
  | ParagraphNode
  | BulletListNode
  | OrderedListNode
  | FieldNode
  | CodeBlockNode
  | ExampleNode
  | RawNode
  | ContextUsageNode;

// Port note (S-ALIAS): PromptNode stays a TypeScript type: the prompt document's boundary contract is promptDocumentJsonSchema and validatePromptDocumentShape; a second, Effect Schema of the recursive tree would duplicate it.
export type PromptNode =
  | PromptDocument
  | PromptBlockNode
  | ListItemNode
  | VariableReferenceNode
  | ReferenceNode;
