import { expect, it } from "@effect/vitest"
import { render } from "@testing-library/react";
import { definePrompt } from "../../../../src";
import { PromptFlowInspector } from "../../../../src/ui/editor/inspector";
import { createPromptEditorModel } from "../../../../src/ui/editor/model";

it("selecting a valid sibling clears the section tag diagnostic", () => {
	const prompt = definePrompt({
		id: "instructions",
		nodes: Array.from({ length: 11 }, (_, index) => ({
			type: "section",
			id: `section-${index}`,
			tag: index === 10 ? "bad tag" : "step",
			children: [],
		})),
	});
	function inspect(selectedNodeId: string) {
		const model = createPromptEditorModel(prompt, { selectedNodeId });
		return (
			<PromptFlowInspector prompt={prompt} model={model}
				selectedEntry={model.selectedEntry} onPromptChange={() => {}} />
		);
	}

	const view = render(inspect("section-10"));
	try {
		expect(view.getByText("invalid_section_tag")).toBeTruthy();
		view.rerender(inspect("section-1"));
		expect(view.queryAllByText("invalid_section_tag")).toHaveLength(0);
	} finally {
		view.unmount();
	}
});
