import { Effect, Option, Schema } from "effect";
import type { StudioPrompt, StudioPromptDetail } from "./studio-prompt";

export type { StudioPrompt };
export type { StudioPromptDetail as LoadedPrompt };

/** The page route for one prompt. The studio has no router: links reload the page. */
export const promptHref = (key: string): string => `/p/${key.replace(/[\u0000- %#?\\]/g, encodeURIComponent)}`;

/** The prompt key in the current URL, or null on the index page. */
export function promptKeyFromPath(pathname: string): string | null {
  const match = /^\/p\/(.+?)\/?$/.exec(pathname);
  return match?.[1] === undefined ? null : decodeURIComponent(match[1]);
}

/** A studio API call failed: the network, a non-2xx answer, or a body of the wrong shape. Status 0: no answer. */
export class StudioRequestError extends Schema.TaggedError<StudioRequestError>()("StudioRequestError", {
  message: Schema.String,
  status: Schema.Number,
}) {}

const ErrorBody = Schema.Struct({ detail: Schema.optionalKey(Schema.String) });
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

/**
 * One request to the studio's own origin, its JSON body decoded with `schema`. The fetch stops when
 * the Effect is interrupted. The queries (src/queries) and the Commands of the prompt page run it.
 */
export function requestJson<S extends Schema.Top & { readonly DecodingServices: never }>(
  path: string,
  schema: S,
  init: RequestInit = {},
): Effect.Effect<S["Type"], StudioRequestError> {
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) => fetch(path, { ...init, signal }),
      catch: (cause) => new StudioRequestError({ message: cause instanceof Error ? cause.message : String(cause), status: 0 }),
    });
    const body = yield* Effect.tryPromise(() => response.json()).pipe(Effect.orElseSucceed((): unknown => ({})));
    if (!response.ok) {
      const detail = Option.flatMap(decodeErrorBody(body), (error) => Option.fromUndefinedOr(error.detail));
      return yield* new StudioRequestError({ message: Option.getOrElse(detail, () => `${path} answered ${response.status}`), status: response.status });
    }
    return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
      Effect.mapError(() => new StudioRequestError({ message: `${path} answered with an unexpected body`, status: response.status })),
    );
  });
}
