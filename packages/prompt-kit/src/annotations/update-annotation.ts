import type { AnnotationReply, PromptAnnotation } from "./schema";

export function resolveAnnotation(
  annotation: PromptAnnotation,
  resolution?: string,
): PromptAnnotation {
  return {
    ...annotation,
    status: "resolved",
    ...(resolution !== undefined ? { resolution } : {}),
  };
}

export function appendAnnotationReply(
  annotation: PromptAnnotation,
  reply: AnnotationReply,
): PromptAnnotation {
  return { ...annotation, replies: [...(annotation.replies ?? []), reply] };
}
