import { Schema } from "effect"

const Path = Schema.Array(Schema.Union([Schema.String, Schema.Number]))
type Path = typeof Path.Type

export function isPathPrefix(prefix: Path, path: Path): boolean {
	return prefix.length <= path.length && prefix.every((segment, index) => segment === path[index]);
}

export function samePath(a: Path, b: Path): boolean {
	return a.length === b.length && isPathPrefix(a, b);
}
