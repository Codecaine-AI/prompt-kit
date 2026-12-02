// The editing surface on four top-level paragraphs (Xray, Yankee, Zulu,
// Whiskey), hosted as the lab hosts it: see index.browser.fixture.ts.
import { mountEditorHost } from "./index.browser.fixture";

export default (root: HTMLElement) =>
	mountEditorHost(root, [
		{ type: "paragraph", id: "para-x", content: ["Xray"] },
		{ type: "paragraph", id: "para-y", content: ["Yankee"] },
		{ type: "paragraph", id: "para-z", content: ["Zulu"] },
		{ type: "paragraph", id: "para-w", content: ["Whiskey"] },
	]);
