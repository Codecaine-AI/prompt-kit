import { Schema } from "effect"

export const PROMPT_KIT_SCHEMA_VERSION = "prompt-kit/v1" as const;

export type PromptKitSchemaVersion = typeof PROMPT_KIT_SCHEMA_VERSION;

// TODO(port:S-ALIAS) PromptArchetype stays a TypeScript type: it uses `string & {}`, which has no exact Schema.
export type PromptArchetype = "singleOutput" | "workflow" | (string & {});

export const PromptMetadata = Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))
export type PromptMetadata = typeof PromptMetadata.Type

export const PromptNodeBase = Schema.Struct({
  id: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  metadata: Schema.mutableKey(Schema.optionalKey(PromptMetadata))
})
export type PromptNodeBase = typeof PromptNodeBase.Type

// TODO(port:S-STRUCT) PromptDocument stays a TypeScript type: it uses PromptKitSchemaVersion, which stays a TypeScript type.
export interface PromptDocument {
  kind: "prompt";
  schemaVersion: PromptKitSchemaVersion;
  id: string;
  title?: string;
  description?: string;
  archetype?: PromptArchetype;
  nodes: PromptBlockNode[];
  metadata?: PromptMetadata;
}

// TODO(port:S-STRUCT) PromptDocumentInput stays a TypeScript type: it uses PromptArchetype, which stays a TypeScript type.
export interface PromptDocumentInput {
  id: string;
  title?: string;
  description?: string;
  archetype?: PromptArchetype;
  nodes?: PromptBlockNode[];
  metadata?: PromptMetadata;
  schemaVersion?: PromptKitSchemaVersion;
}

// TODO(port:S-STRUCT) SectionNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface SectionNode extends PromptNodeBase {
  type: "section";
  tag: string;
  title?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  children: PromptBlockNode[];
}

// TODO(port:S-STRUCT) ParagraphNode stays a TypeScript type: it uses PromptInline, which stays a TypeScript type.
export interface ParagraphNode extends PromptNodeBase {
  type: "paragraph";
  content: PromptInline[];
}

// TODO(port:S-STRUCT) BulletListNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface BulletListNode extends PromptNodeBase {
  type: "bulletList";
  items: ListItemNode[];
}

// TODO(port:S-STRUCT) OrderedListNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface OrderedListNode extends PromptNodeBase {
  type: "orderedList";
  items: ListItemNode[];
  start?: number;
}

// TODO(port:S-STRUCT) ListItemNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface ListItemNode extends PromptNodeBase {
  type: "listItem";
  content: PromptInline[];
  children?: PromptBlockNode[];
}

// TODO(port:S-STRUCT) FieldNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface FieldNode extends PromptNodeBase {
  type: "field";
  label: string;
  value: PromptInline[];
  children?: PromptBlockNode[];
}

export const CodeBlockNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("codeBlock")),
  language: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  code: Schema.mutableKey(Schema.String)
})
export type CodeBlockNode = typeof CodeBlockNode.Type

// TODO(port:S-STRUCT) ExampleNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface ExampleNode extends PromptNodeBase {
  type: "example";
  title?: string;
  children: PromptBlockNode[];
}

export const RawNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("raw")),
  value: Schema.mutableKey(Schema.String)
})
export type RawNode = typeof RawNode.Type

// TODO(port:S-STRUCT) ContextUsageNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface ContextUsageNode extends PromptNodeBase {
  type: "contextUsage";
  contextId: string;
  tag?: string;
  instructions: PromptBlockNode[];
}

// TODO(port:S-STRUCT) VariableReferenceNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export interface VariableReferenceNode extends PromptNodeBase {
  type: "variable";
  name: string;
  fallback?: PromptInline[];
}

export const ReferenceNode = Schema.Struct({
  ...PromptNodeBase.fields,
  type: Schema.mutableKey(Schema.Literal("reference")),
  kind: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.String)
})
export type ReferenceNode = typeof ReferenceNode.Type

// TODO(port:S-ALIAS) PromptInline stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
export type PromptInline = string | VariableReferenceNode | ReferenceNode;

// TODO(port:S-ALIAS) PromptListNode stays a TypeScript type: it uses BulletListNode, which stays a TypeScript type.
export type PromptListNode = BulletListNode | OrderedListNode;

// TODO(port:S-ALIAS) PromptBlockNode stays a TypeScript type: it is part of a reference cycle, and a recursive Schema needs a typed Schema.suspend.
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

// TODO(port:S-ALIAS) PromptNode stays a TypeScript type: it uses PromptDocument, which stays a TypeScript type.
export type PromptNode =
  | PromptDocument
  | PromptBlockNode
  | ListItemNode
  | VariableReferenceNode
  | ReferenceNode;
