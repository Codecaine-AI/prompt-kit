function container(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

export function differences(a: unknown, b: unknown, path = "$"): string[] {
  if (a === b) return [];
  if (!container(a) || !container(b) || Array.isArray(a) !== Array.isArray(b)) return [path];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].sort().flatMap(key => {
    const child = Array.isArray(a) ? `${path}[${key}]` : `${path}[${JSON.stringify(key)}]`;
    if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) return [child];
    return differences(a[key], b[key], child);
  });
}

if (import.meta.main) {
  const [a, b] = Bun.argv.slice(2);
  if (!a || !b) throw new Error("Usage: capture-diff.ts <a.json> <b.json>");
  const paths = differences(await Bun.file(a).json(), await Bun.file(b).json());
  for (const path of paths) console.log(path);
  process.exitCode = paths.length ? 1 : 0;
}
