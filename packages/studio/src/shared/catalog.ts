import type { StudioPrompt, StudioPromptDetail } from "../../server/studio-api";
import { STUDIO_CATALOG_PATH, STUDIO_PROMPT_PATH } from "./catalog-paths";

export type { StudioPrompt };
export type { StudioPromptDetail as LoadedPrompt };

/** The page route for one prompt. The studio has no router: links reload the page. */
export const promptHref = (key: string): string => `/p/${key.replace(/[\u0000-\u0020%#?\\]/g, encodeURIComponent)}`;

/** The prompt key in the current URL, or null on the index page. */
export function promptKeyFromPath(pathname: string): string | null {
  const match = /^\/p\/(.+?)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

// TODO(port:A-FN): getJson: convertible: no await or throw in try, no runner in reach, no returned Promise
async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  const body = (await response.json().catch(() => ({}))) as T & { detail?: string };
  if (!response.ok) throw new Error(body.detail ?? `${path} answered ${response.status}`);
  return body;
}

export const fetchCatalog = () => getJson<{ workspace: string; prompts: StudioPrompt[] }>(STUDIO_CATALOG_PATH);
export const fetchPrompt = (key: string) => getJson<StudioPromptDetail>(`${STUDIO_PROMPT_PATH}?key=${encodeURIComponent(key)}`);
