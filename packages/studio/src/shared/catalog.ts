import { Data, Effect, Option, Schema } from "effect";
import { STUDIO_CATALOG_PATH, STUDIO_PROMPT_PATH } from "./catalog-paths";
import { StudioCatalog, StudioPromptDetail, type StudioPrompt } from "./studio-prompt";

export type { StudioPrompt };
export type { StudioPromptDetail as LoadedPrompt };

/** The page route for one prompt. The studio has no router: links reload the page. */
export const promptHref = (key: string): string => `/p/${key.replace(/[\u0000- %#?\\]/g, encodeURIComponent)}`;

/** The prompt key in the current URL, or null on the index page. */
export function promptKeyFromPath(pathname: string): string | null {
  const match = /^\/p\/(.+?)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

/** A studio API call failed: the network, a non-2xx answer, or a body of the wrong shape. */
export class StudioRequestError extends Data.TaggedError("StudioRequestError")<{
  readonly message: string;
  readonly status?: number;
  readonly cause?: unknown;
}> {}

const ErrorBody = Schema.Struct({ detail: Schema.optionalKey(Schema.String) });
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

function getJson<S extends Schema.Top & { readonly DecodingServices: never }>(path: string, schema: S): Effect.Effect<S["Type"], StudioRequestError> {
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () => fetch(path),
      catch: (cause) => new StudioRequestError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
    });
    const body = yield* Effect.tryPromise(() => response.json()).pipe(Effect.orElseSucceed((): unknown => ({})));
    if (!response.ok) {
      const detail = Option.flatMap(decodeErrorBody(body), (error) => Option.fromUndefinedOr(error.detail));
      return yield* new StudioRequestError({ message: Option.getOrElse(detail, () => `${path} answered ${response.status}`), status: response.status });
    }
    return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
      Effect.mapError((cause) => new StudioRequestError({ message: `${path} answered with an unexpected body`, status: response.status, cause })),
    );
  });
}

/** The page's one runner: the React views call these Promise facades. */
const run = <A>(effect: Effect.Effect<A, StudioRequestError>): Promise<A> => Effect.runPromise(effect);

export const fetchCatalog = (): Promise<StudioCatalog> => run(getJson(STUDIO_CATALOG_PATH, StudioCatalog));
export const fetchPrompt = (key: string): Promise<StudioPromptDetail> =>
  run(getJson(`${STUDIO_PROMPT_PATH}?key=${encodeURIComponent(key)}`, StudioPromptDetail));
