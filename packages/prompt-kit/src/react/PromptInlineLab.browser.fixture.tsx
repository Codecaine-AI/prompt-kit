/**
 * The React `PromptInlineLab` in a real React 19 host, for its browser check.
 * `window.__host` mounts and unmounts the lab and reads what the host heard.
 * The lab's Layer also carries the probe's fiber counter, so the check sees
 * the lab's fibers.
 */
import { Layer, Metric } from "effect";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PromptDocument } from "../document/nodes/types";
import { usePromptInlineLabMount, type PromptInlineLabProps, type PromptSaveOutcome } from "./PromptInlineLab";
import { PromptKitMount } from "./PromptKitMount";

const probe = (globalThis as unknown as { __probe: { fiberMetrics: Metric.FiberRuntimeMetricsService; exclude: (t: EventTarget) => void } }).__probe;
const counted = Layer.succeed(Metric.FiberRuntimeMetrics, probe.fiberMetrics);

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "browser-doc",
	nodes: [
		{
			type: "section",
			id: "workflow",
			tag: "workflow",
			children: [
				{ type: "paragraph", id: "intro", content: ["Read the scene."] },
				{ type: "paragraph", id: "outro", content: ["Check the result."] },
			],
		},
	],
};

const saves: Array<string> = [];
const drafts: Array<string> = [];
let show: (next: boolean) => void = () => {};
let rekey: () => void = () => {};

/** `PromptInlineLab`, with the fiber counter merged into its Layer. */
function CountedLab(props: PromptInlineLabProps) {
	const mount = usePromptInlineLabMount(props);
	return <PromptKitMount {...mount} layer={Layer.merge(mount.layer, counted)} />;
}

function Host() {
	const [shown, setShown] = useState(false);
	const [instance, setInstance] = useState(0);
	show = setShown;
	rekey = () => setInstance((n) => n + 1);
	if (!shown) return null;
	return (
		<div data-testid="host" style={{ display: "flex", height: "600px", width: "100%" }}>
			<CountedLab
				key={instance}
				prompt={prompt}
				onDraftChange={(draft) => drafts.push(JSON.stringify(draft))}
				onSave={async (draft): Promise<PromptSaveOutcome> => {
					saves.push(JSON.stringify(draft));
					return { hash: `hash-${saves.length}` };
				}}
				revisionsZone={<em data-testid="revisions">Revision 3</em>}
			/>
		</div>
	);
}

export default (root: HTMLElement) => {
	probe.exclude(root);
	createRoot(root).render(
		<StrictMode>
			<Host />
		</StrictMode>,
	);
	(globalThis as unknown as { __host: unknown }).__host = {
		mount: () => show(true),
		unmount: () => show(false),
		/** Replaces the lab with a new instance in one commit, as a host does with a `key`. */
		remount: () => rekey(),
		saves: () => [...saves],
		drafts: () => [...drafts],
	};
};
