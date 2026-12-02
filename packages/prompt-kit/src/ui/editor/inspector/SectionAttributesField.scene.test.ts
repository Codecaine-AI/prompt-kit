import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
	SectionAttributesField,
	SectionAttributesFieldEvents,
	SectionAttributesFieldMessage,
} from "./SectionAttributesField";

const requested = (attrs?: Record<string, string | number | boolean>) =>
	SectionAttributesFieldEvents.RequestedAttrs(attrs === undefined ? {} : { attrs });

/** The `index`th match of `locator`, in document order. */
const nth = (locator: Locator.Locator, index: number) =>
	Locator.make(`${locator.description} #${index}`, (root) => locator.all(root).slice(index, index + 1));

describe("SectionAttributesField", () => {
	// Each scene plays the parent too: it commits every record the field asks for.
	it.effect("scene: a new row's name is sanitized and commits the record", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SectionAttributesField, {});
			s.expect(HtmlLocator.placeholder("name")).toBeAbsent()
				.click("Add attribute")
				.emitted(requested())
				.type(HtmlLocator.placeholder("name"), "due date")
				.emitted(requested({ due_date: "" }))
				.props({ attrs: { due_date: "" } })
				.expect(HtmlLocator.placeholder("name")).toHaveValue("due_date")
				.type(HtmlLocator.placeholder("value"), "friday")
				.emitted(requested({ due_date: "friday" }))
				.props({ attrs: { due_date: "friday" } })
				.expect(HtmlLocator.placeholder("value")).toHaveValue("friday");
		}));

	it.effect("scene: a repeated name is flagged and left out of the record", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SectionAttributesField, { attrs: { priority: "high" } });
			s.click("Add attribute")
				.emitted(requested({ priority: "high" }))
				.expect(HtmlLocator.placeholder("name")).toHaveCount(2)
				.type(nth(HtmlLocator.placeholder("name"), 1), "priority")
				.emitted(requested({ priority: "high" }))
				.expect(Locator.text("Repeated name — not saved.")).toExist()
				.expect(Locator.attr("aria-invalid", "true")).toHaveCount(1)
				.expect(nth(HtmlLocator.placeholder("name"), 1)).toHaveAttribute("aria-invalid", "true");
		}));

	it.effect("scene: removing a row commits the record without it", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SectionAttributesField, { attrs: { priority: "high" } });
			s.expect(HtmlLocator.placeholder("value")).toHaveValue("high")
				.click(HtmlLocator.role("button", { name: "Remove attribute" }))
				.emitted(requested())
				.props({})
				.expect(HtmlLocator.placeholder("name")).toBeAbsent();
		}));

	it.effect("story: a stored number keeps its type when a neighbour is edited", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(SectionAttributesField, { attrs: { level: 2, tone: "calm" } });
			const tone = s.model.rows[1];
			assert.isDefined(tone);
			s.send(SectionAttributesFieldMessage.UpdatedRowValue({ id: tone?.id ?? -1, value: "warm" }))
				.emitted(requested({ level: 2, tone: "warm" }));
		}));

	it.effect("story: a record from elsewhere reseeds the rows, and the record it wrote does not", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(SectionAttributesField, { attrs: { priority: "high" } });
			// A row with no name yet is not in the record, so the parent's echo keeps it.
			s.send(SectionAttributesFieldMessage.ClickedAdd()).emitted(requested({ priority: "high" }));
			s.send(SectionAttributesFieldMessage.UpdatedRowValue({ id: 1, value: "draft" })).emitted(requested({ priority: "high" }));
			assert.deepStrictEqual(s.model.rows.map((row) => [row.key, row.value]), [["priority", "high"], ["", "draft"]]);
			// An undo brings back another record: the rows follow it.
			s.props({ attrs: { priority: "low" } })
				.send(SectionAttributesFieldMessage.ClickedAdd())
				.emitted(requested({ priority: "low" }));
			assert.deepStrictEqual(s.model.rows.map((row) => [row.key, row.value]), [["priority", "low"], ["", ""]]);
		}));
});
