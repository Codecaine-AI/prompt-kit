type Path = readonly (string | number)[];

export function isPathPrefix(prefix: Path, path: Path): boolean {
	return prefix.length <= path.length && prefix.every((segment, index) => segment === path[index]);
}

export function samePath(a: Path, b: Path): boolean {
	return a.length === b.length && isPathPrefix(a, b);
}
