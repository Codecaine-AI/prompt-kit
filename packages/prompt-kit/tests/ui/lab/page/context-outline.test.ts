import { describe, expect, it } from "@effect/vitest";

import { contextOutlineSections } from "../../../../src/ui/lab/page/context-outline";

// Two top-level sections plus one depth-1 container; a `name` attribute and a
// `path` attribute exercise the label rule (name, then title, then path, then
// the bare tag).
const SECTIONED = [
	"<repo_files>",
	'    <file path="a.ts">',
	"        export const a = 1;",
	"    </file>",
	"</repo_files>",
	'<task name="summary">',
	"    Summarize the diff.",
	"</task>",
].join("\n");

describe("contextOutlineSections", () => {
	it("finds a tool name on multiline attribute rows", () => {
		const displayedTools = [
			"<available_tools>",
			"    <tool",
			'        name="kv2_search"',
			'        label="Search knowledge"',
			"    />",
			"</available_tools>",
		].join("\n");
		expect(contextOutlineSections(displayedTools)).toEqual([
			{ row: 0, nodeId: "context:0", label: "available_tools", depth: 0 },
			{ row: 1, nodeId: "context:1", label: "kv2_search", depth: 1 },
		]);
	});

	it("entries are top-level opens plus depth-1 containers, identity attributes first", () => {
		expect(contextOutlineSections(SECTIONED)).toEqual([
			{ row: 0, nodeId: "context:0", label: "repo_files", depth: 0 },
			{ row: 1, nodeId: "context:1", label: "a.ts", depth: 1 },
			{ row: 5, nodeId: "context:5", label: "summary", depth: 0 },
		]);
	});

	it("deeper containers, self-closing tags, and fenced text are not entries", () => {
		const content = [
			"<a>",
			"    <b>",
			"        <c>",
			"        </c>",
			"    </b>",
			"    <meta ref=\"x\" />",
			"    ```",
			"    <d>",
			"    ```",
			"</a>",
		].join("\n");
		expect(contextOutlineSections(content).map((s) => s.label)).toEqual([
			"a",
			"b",
		]);
	});
});

