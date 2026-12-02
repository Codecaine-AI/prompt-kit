import type { PromptBlockNode, PromptDocument } from "../document/nodes/types";
import type {
	PromptBlockNodePatch,
	PromptInsertStep,
	PromptMoveStep,
	PromptRemoveStep,
	PromptStep,
	PromptUpdateStep,
} from "../ui/editor/transactions";
import type { PromptNodePath } from "../ui/editor/model";
import { Schema } from "effect"

export type {
	PromptBlockNodePatch,
	PromptInsertStep,
	PromptMoveStep,
	PromptRemoveStep,
	PromptStep,
	PromptUpdateStep,
} from "../ui/editor/transactions";
export type { PromptNodePath } from "../ui/editor/model";

/** The stable address used by authoring clients for `PromptDocument.nodes`. */
export const PROMPT_DOCUMENT_ROOT_ID = "$root" as const;

// Port note (S-ALIAS): PromptEditOp stays a TypeScript type: edit ops are decoded against the JSON Schema in authoring/schema.ts, the contract MCP clients get; a second, Effect Schema would duplicate it.
export type PromptEditOp =
	| { op: "update_node"; nodeId: string; patch: PromptBlockNodePatch }
	| { op: "insert_after"; refNodeId: string; node: PromptBlockNode }
	| {
			op: "insert_into";
			/** A block node id, or `$root` for `PromptDocument.nodes`. */
			parentNodeId: string;
			index?: number | undefined;
			node: PromptBlockNode;
	  }
	| { op: "remove_node"; nodeId: string }
	| { op: "move_after"; nodeId: string; refNodeId: string };

export const PromptEditOpErrorCode = Schema.Literals(["invalid_op_shape", "invalid_patch", "unknown_node", "cannot_contain_children", "cannot_change_id", "cannot_change_type", "noop_update", "move_ref_inside_subtree", "empty_ops"])
export type PromptEditOpErrorCode = typeof PromptEditOpErrorCode.Type

export const PromptEditOpError = Schema.Struct({
  code: Schema.mutableKey(PromptEditOpErrorCode),
  opIndex: Schema.mutableKey(Schema.Number),
  nodeId: Schema.mutableKey(Schema.optional(Schema.String)),
  message: Schema.mutableKey(Schema.String)
})
export type PromptEditOpError = typeof PromptEditOpError.Type

// Port note (S-STRUCT): CompilePromptEditOpsSuccess stays a TypeScript type: an in-process compiler result, not data that crosses a boundary, so no Schema decodes it.
export interface CompilePromptEditOpsSuccess {
	ok: true;
	steps: PromptStep[];
	/** Scratch document with every operation applied. The input is not mutated. */
	doc: PromptDocument;
	changedIds: string[];
}

export const CompilePromptEditOpsFailure = Schema.Struct({
  ok: Schema.mutableKey(Schema.Literal(false)),
  errors: Schema.mutableKey(Schema.mutable(Schema.Array(PromptEditOpError)))
})
export type CompilePromptEditOpsFailure = typeof CompilePromptEditOpsFailure.Type

// Port note (S-ALIAS): CompilePromptEditOpsResult stays a TypeScript type: an in-process compiler result, not data that crosses a boundary, so no Schema decodes it.
export type CompilePromptEditOpsResult =
	| CompilePromptEditOpsSuccess
	| CompilePromptEditOpsFailure;

// Port note (S-ALIAS): ParsePromptEditOpsResult stays a TypeScript type: edit ops are decoded against the JSON Schema in authoring/schema.ts, the contract MCP clients get; a second, Effect Schema would duplicate it.
export type ParsePromptEditOpsResult =
	| { ok: true; ops: PromptEditOp[] }
	| { ok: false; errors: PromptEditOpError[] };

// Port note (S-STRUCT): PromptAddressEntry stays a TypeScript type: an in-process computed address map entry, not data that crosses a boundary, so no Schema decodes it.
export interface PromptAddressEntry {
	nodeId: string;
	type: PromptBlockNode["type"];
	path: PromptNodePath;
	/** Structural parent. May name a non-addressable list item omitted from `nodes`. */
	parentNodeId: string;
	index: number;
}

// Port note (S-STRUCT): PromptAddressMap stays a TypeScript type: an in-process computed address map, not data that crosses a boundary, so no Schema decodes it.
export interface PromptAddressMap {
	rootId: typeof PROMPT_DOCUMENT_ROOT_ID;
	nodes: PromptAddressEntry[];
}

export const PromptLintProfile = Schema.Literals(["agent", "single-output", "generic"])
export type PromptLintProfile = typeof PromptLintProfile.Type
export const PromptLintSeverity = Schema.Literals(["error", "warning"])
export type PromptLintSeverity = typeof PromptLintSeverity.Type

export const PromptLintFinding = Schema.Struct({
  code: Schema.mutableKey(Schema.String),
  severity: Schema.mutableKey(PromptLintSeverity),
  message: Schema.mutableKey(Schema.String),
  nodeId: Schema.mutableKey(Schema.optional(Schema.String))
})
export type PromptLintFinding = typeof PromptLintFinding.Type
