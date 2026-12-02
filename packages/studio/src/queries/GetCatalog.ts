import { Query } from "@effect/ui";
import { requestJson, StudioRequestError } from "../shared/catalog";
import { STUDIO_CATALOG_PATH } from "../shared/catalog-paths";
import { StudioCatalog } from "../shared/studio-prompt";

/** The catalog's prompts, read once per page load: the studio has no router, so a link reloads the page. */
export class GetCatalog extends Query.Service<GetCatalog>()("studio/GetCatalog", {
  success: StudioCatalog,
  error: StudioRequestError,
  // The data changes only through the studio's own writes and agent events, which invalidate it.
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(() => requestJson(STUDIO_CATALOG_PATH, StudioCatalog));
}
