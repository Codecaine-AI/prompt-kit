import { expect, test } from "bun:test";
import { promptHref, promptKeyFromPath } from "../src/shared/catalog";

test("a catalog link opens the full prompt ID when it contains a number sign", () => {
  const key = "letters/draft#2";
  const destination = new URL(promptHref(key), "http://studio.local");
  expect(promptKeyFromPath(destination.pathname)).toBe(key);
});

test("catalog links keep literal percent escapes distinct from path delimiters", () => {
  const key = "letters/draft%232";
  const destination = new URL(promptHref(key), "http://studio.local");
  expect(promptKeyFromPath(destination.pathname)).toBe(key);
});
