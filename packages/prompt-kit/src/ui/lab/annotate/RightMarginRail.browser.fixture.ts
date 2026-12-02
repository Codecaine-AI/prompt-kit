import { BrowserHost } from "@effect/ui/html";
import { Effect } from "effect";
import { RightMarginRail } from "./RightMarginRail";

/**
 * A stand-in for the editor's [data-prompt-flow-rows] container: ten 26px
 * rows (row 4 wraps to two lines), with the rail placed inside it.
 */
export default (root: HTMLElement) => {
	const doc = root.ownerDocument;
	const rows = doc.createElement("div");
	rows.dataset["promptFlowRows"] = "";
	rows.style.cssText = "position:relative;width:400px;margin:40px 0 0 40px";
	for (let index = 0; index < 10; index++) {
		const row = doc.createElement("div");
		row.dataset["rowIndex"] = String(index);
		row.style.cssText = `height:${index === 4 ? 52 : 26}px`;
		row.textContent = `Row ${index}`;
		rows.append(row);
	}
	root.append(rows);
	const holder = doc.createElement("div");
	holder.style.display = "contents";
	rows.append(holder);
	Effect.runFork(
		Effect.scoped(
			Effect.gen(function* () {
				yield* BrowserHost.mountEffect(
					RightMarginRail,
					{
						groups: [
							{ nodeId: "para-1", row: 2, threads: [{ key: "R1", label: "R1", body: "Tighten", agent: false }] },
							{ nodeId: "list-1", row: 6, threads: [{ key: "R2", label: "R2", body: "Shorter", agent: true }] },
						],
					},
					holder,
				);
				yield* Effect.never;
			}),
		),
	);
};
