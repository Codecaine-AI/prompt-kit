import { TestHost } from "@effect/ui/testing";
import { Effect } from "effect";

/** Settles the test host until `check` holds: real HTTP answers outlast a settle's quiet macrotasks. */
export const settleUntil = (check: () => boolean, what: string) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 300; attempt++) {
      yield* TestHost.settle;
      if (check()) return;
      // A real macrotask, whatever clock the test runs on.
      yield* Effect.callback<void>((resume) => {
        const timer = setTimeout(() => resume(Effect.void), 10);
        return Effect.sync(() => clearTimeout(timer));
      });
    }
    return yield* Effect.die(new Error(`Timed out waiting for ${what}`));
  });
