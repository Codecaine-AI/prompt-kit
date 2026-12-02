import { Query } from "@effect/ui";
import { Schema } from "effect";
import { requestJson, StudioRequestError } from "../shared/catalog";
import { STUDIO_PROMPT_PATH } from "../shared/catalog-paths";
import { StudioPromptDetail } from "../shared/studio-prompt";

/** One catalog prompt: its document, its hash and its declared variables. An agent's change reloads it (RefreshPrompt). */
export class GetPrompt extends Query.Service<GetPrompt>()("studio/GetPrompt", {
  args: { key: Schema.String },
  success: StudioPromptDetail,
  error: StudioRequestError,
  // The data changes only through the studio's own writes and agent events, which invalidate it.
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(({ key }) => requestJson(`${STUDIO_PROMPT_PATH}?key=${encodeURIComponent(key)}`, StudioPromptDetail));
}
