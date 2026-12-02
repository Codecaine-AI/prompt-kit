import { Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import { PROMPT_STYLE_DEFAULTS } from "./prompt-style-settings";
import {
	PromptStyleRail,
	PromptStyleRailEvents,
	PromptStyleRailMessage,
	ReadOpenSections,
	StoreOpenSection,
} from "./PromptStyleRail";

const props = { settings: { ...PROMPT_STYLE_DEFAULTS } };

describe("PromptStyleRail", () => {
	it.effect("story: reads the stored fold state, and a fold the user made first wins", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptStyleRail, props);
			s.expectExact(ReadOpenSections);
			// The user folds Type before the read lands.
			s.keepPending(ReadOpenSections).send(PromptStyleRailMessage.ClickedSectionHeader({ title: "Type" }));
			assert.deepStrictEqual(s.model.openSections, { Type: false });
			s.resolve(StoreOpenSection, undefined);
			s.resolve(
				ReadOpenSections,
				PromptStyleRailMessage.CompletedReadOpenSections({ sections: { Type: true, Layout: true } }),
			);
			assert.deepStrictEqual(s.model.openSections, { Type: false, Layout: true });
		}),
	);

	it.effect("story: a section header flips its default and stores the new state", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptStyleRail, props);
			s.resolve(ReadOpenSections, PromptStyleRailMessage.CompletedReadOpenSections({ sections: {} }));
			s.send(PromptStyleRailMessage.ClickedSectionHeader({ title: "Layout" })).expectExact(StoreOpenSection);
			assert.deepStrictEqual(s.pending[0]?.command.args, { title: "Layout", open: true });
			s.resolve(StoreOpenSection, undefined);
			s.send(PromptStyleRailMessage.ClickedSectionHeader({ title: "Type" }));
			assert.deepStrictEqual(s.pending[0]?.command.args, { title: "Type", open: false });
			s.resolve(StoreOpenSection, undefined);
			assert.deepStrictEqual(s.model.openSections, { Layout: true, Type: false });
		}),
	);

	it.effect("story: a changed control asks for the settings with that one value changed", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptStyleRail, props);
			s.resolve(ReadOpenSections, PromptStyleRailMessage.CompletedReadOpenSections({ sections: {} }));
			s.send(PromptStyleRailMessage.UpdatedSetting({ key: "fontSize", value: 18 }));
			s.emitted(PromptStyleRailEvents.RequestedSettings({ settings: { ...PROMPT_STYLE_DEFAULTS, fontSize: 18 } }));
			s.send(PromptStyleRailMessage.ClickedReset()).emitted(PromptStyleRailEvents.RequestedReset());
			s.send(PromptStyleRailMessage.ClickedClose()).emitted(PromptStyleRailEvents.RequestedClose());
		}),
	);
});
