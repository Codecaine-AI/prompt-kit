import { Schema } from "effect"

export const PromptDiagnosticSeverity = Schema.Literals(["error", "warning"])
export type PromptDiagnosticSeverity = typeof PromptDiagnosticSeverity.Type

export const PromptDiagnostic = Schema.Struct({
  severity: Schema.mutableKey(PromptDiagnosticSeverity),
  code: Schema.mutableKey(Schema.String),
  message: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Union([Schema.String, Schema.Number]))))),
  nodeId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type PromptDiagnostic = typeof PromptDiagnostic.Type

export const PromptValidationResult = Schema.Struct({
  ok: Schema.mutableKey(Schema.Boolean),
  diagnostics: Schema.mutableKey(Schema.mutable(Schema.Array(PromptDiagnostic)))
})
export type PromptValidationResult = typeof PromptValidationResult.Type
