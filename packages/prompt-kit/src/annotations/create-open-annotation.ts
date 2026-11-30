import type { PromptAnnotation } from "./schema";
import type { AnnotationStoreAddInput } from "./store";

export function createOpenAnnotation(input: AnnotationStoreAddInput): PromptAnnotation {
  return {
    id: crypto.randomUUID(),
    target: input.target,
    body: input.body,
    intent: input.intent,
    author: input.author,
    status: "open",
    createdAt: new Date().toISOString(),
  };
}
