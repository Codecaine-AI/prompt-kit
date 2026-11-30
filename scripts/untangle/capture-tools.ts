const tools: Record<string, "read" | "write"> = {
  prompts_capabilities: "read", prompts_discover: "read", prompts_begin: "read",
  prompts_guidance: "read", prompts_read: "read", prompts_check: "read", prompts_requests: "read",
  prompts_apply_ops: "write", prompts_request_reply: "write", prompts_undo: "write",
};

export function toolClass(name: string) {
  if (!Object.hasOwn(tools, name)) throw new Error(`Unclassified capture tool: ${name}`);
  return tools[name];
}
