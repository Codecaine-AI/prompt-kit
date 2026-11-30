import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

interface EnvHit { name: string; file: string; line: number }

export const DEPENDENCY_NAMES: readonly { name: string; cite: string }[] = [
  { name: "CODECAINE_ACTION_LOG", cite: "@codecaine-ai/action-log src/log.ts defaultPath: unset means ~/.codecaine/action-log.sqlite (called by packages/prompt-kit-mcp/src/daemon.ts recordCall)" },
  { name: "HOME", cite: "node:os homedir(): every ~ default, such as packages/prompt-kit-mcp/src/lifecycle.ts stateDirectory" },
  { name: "T3CODE_THREAD_ID", cite: "@codecaine-ai/action-log src/log.ts identityFromEnv (called by packages/prompt-kit-mcp/src/mcp.ts)" },
  { name: "AI_AGENT", cite: "@codecaine-ai/action-log src/log.ts identityFromEnv (called by packages/prompt-kit-mcp/src/mcp.ts)" },
  { name: "TMPDIR", cite: "node:os tmpdir(): the lock root of packages/prompt-kit-server/src/store.ts createPromptStore" },
];

function unwrap(node: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
         ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

function isEnv(node: ts.Node, aliases: ReadonlySet<string>): boolean {
  node = unwrap(node);
  return (ts.isIdentifier(node) && aliases.has(node.text)) ||
    (ts.isPropertyAccessExpression(node) && node.name.text === "env") ||
    (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === "env");
}

export function scanText(file: string, text: string): EnvHit[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  // Conservatively include all literal values when nested scopes reuse a name.
  const keys = new Map<string, Set<string>>();
  const aliases = new Set(["env"]);
  function collect(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
        ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const)) {
      const value = unwrap(node.initializer);
      if (isEnv(value, aliases)) aliases.add(node.name.text);
      if (ts.isStringLiteralLike(value)) {
        const values = keys.get(node.name.text) ?? new Set<string>();
        values.add(value.text);
        keys.set(node.name.text, values);
      }
    }
    ts.forEachChild(node, collect);
  }
  collect(source);
  const hits: EnvHit[] = [];
  function add(name: string, node: ts.Node) {
    hits.push({ name, file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  }
  function visit(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node) && isEnv(node.expression, aliases)) add(node.name.text, node);
    if (ts.isElementAccessExpression(node) && isEnv(node.expression, aliases)) {
      const key = unwrap(node.argumentExpression);
      if (ts.isStringLiteralLike(key)) add(key.text, node);
      else if (ts.isIdentifier(key)) for (const name of keys.get(key.text) ?? []) add(name, node);
    }
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      if (first && ts.isStringLiteralLike(first) && /^[A-Z][A-Z0-9]*_[A-Z0-9_]*$/.test(first.text)) add(first.text, first);
    }
    if (ts.isVariableDeclaration(node) && node.initializer && isEnv(node.initializer, aliases) && ts.isObjectBindingPattern(node.name)) {
      for (const entry of node.name.elements) {
        const key = entry.propertyName ?? entry.name;
        if (!entry.dotDotDotToken && (ts.isIdentifier(key) || ts.isStringLiteralLike(key))) add(key.text, entry);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return hits;
}

export function scanRepo(root: string): EnvHit[] {
  const run = Bun.spawnSync(["git", "-C", root, "ls-files", "-z", "--", "packages", "scripts"]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  const hits = run.stdout.toString().split("\0").filter(file => /\.tsx?$/.test(file))
    .flatMap(file => scanText(file, readFileSync(join(root, file), "utf8")));
  return hits.concat(DEPENDENCY_NAMES.map(({ name, cite }) => ({ name, file: cite, line: 0 })));
}
