import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { ContextSurface, TrackContextSection } from "./ContextSurface";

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

const outline = HtmlLocator.role("navigation", { name: "Prompt sections" });
const tracking = (scroll: { row: number; click: number } | null, on = true) =>
	TrackContextSection({ rows: on ? [0, 1, 5] : [], tracking: on, scroll });

describe("ContextSurface", () => {
	it.effect("lists the preview's sections, names only", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: SECTIONED } });
			// A map, not a chart: an entry's visible content is exactly its name.
			s.expectMount(tracking(null))
				.expect(outline).toHaveText("repo_filesa.tssummary")
				.expect(Locator.attr("data-context-scroll", "context")).toHaveStyle({ maxWidth: "var(--prompt-editor-content-width, 88ch)" });
		}));

	it.effect("clicking an entry marks it active at once and asks the scroller to bring it up", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: SECTIONED } });
			s.expectMount(tracking(null))
				.click(HtmlLocator.role("button", { name: "repo_files" }))
				.expectMount(tracking({ row: 0, click: 1 }))
				.expect(HtmlLocator.role("button", { name: "repo_files" })).toHaveAttribute("aria-current", "location")
				.expect(HtmlLocator.role("button", { name: "summary" })).toHaveAttribute("aria-current", false)
				// Scroll-spy reports move the mark.
				.mounted(TrackContextSection, 5)
				.expect(HtmlLocator.role("button", { name: "summary" })).toHaveAttribute("aria-current", "location");
		}));

	it.effect("flat text and absent context show no outline", () =>
		Effect.gen(function* () {
			const flat = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: "just some prose\nno tags here" } });
			flat.expectMount(tracking(null, false)).expect(outline).toBeAbsent();
			const blank = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: "   " } });
			blank.expect(outline).toBeAbsent().expect(Locator.text("This agent has no context module.")).toExist();
			const none = yield* HtmlScene.make(ContextSurface, {});
			none.expect(outline).toBeAbsent().expect(Locator.text("This agent has no context module.")).toExist();
			const failed = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: null, modulePath: "ctx.ts" } });
			failed.expect(Locator.text("The context preview could not be assembled for this agent.")).toExist();
		}));

	it.effect("the host's width guard suppresses the column", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ContextSurface, { context: { renderedContext: SECTIONED }, showOutline: false });
			s.expectMount(TrackContextSection({ rows: [0, 1, 5], tracking: false, scroll: null })).expect(outline).toBeAbsent();
		}));
});

