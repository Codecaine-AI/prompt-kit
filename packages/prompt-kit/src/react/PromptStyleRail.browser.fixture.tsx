/**
 * The React PromptStyleRail and PromptStyleSidebar in a real React 19 host
 * under StrictMode, for their browser check. The host owns the settings, the
 * width and the visibility, as a lab page does, and records every callback.
 * `window.__host` shows one of the two, hides it, and reads what was called.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { PROMPT_STYLE_DEFAULTS, type PromptStyleSettings } from "../ui/style/prompt-style-settings";
import { PromptStyleRail } from "./PromptStyleRail";
import { PromptStyleSidebar } from "./PromptStyleSidebar";

type Shown = "rail" | "sidebar" | "floating" | null;
type Call =
	| { readonly name: "onChange"; readonly settings: PromptStyleSettings }
	| { readonly name: "onReset" | "onClose" }
	| { readonly name: "onWidthChange"; readonly width: number };

const probe = (globalThis as unknown as { __probe: { exclude: (target: EventTarget) => void } }).__probe;
const calls: Array<Call> = [];
let show: (next: Shown) => void = () => {};

function Host() {
	const [shown, setShown] = useState<Shown>(null);
	const [settings, setSettings] = useState<PromptStyleSettings>({ ...PROMPT_STYLE_DEFAULTS });
	const [width, setWidth] = useState(340);
	show = setShown;
	const onChange = (next: PromptStyleSettings) => {
		calls.push({ name: "onChange", settings: next });
		setSettings(next);
	};
	const onReset = () => {
		calls.push({ name: "onReset" });
		setSettings({ ...PROMPT_STYLE_DEFAULTS });
	};
	const onClose = () => {
		calls.push({ name: "onClose" });
		setShown(null);
	};
	if (shown === null) return null;
	return (
		<div data-testid="host" style={{ display: "flex", height: 600 }}>
			<main style={{ flex: 1 }} />
			{shown === "rail" ? (
				<div style={{ width: 340, height: 600 }}>
					<PromptStyleRail settings={settings} onChange={onChange} onReset={onReset} onClose={onClose} className="rail-under-test" />
				</div>
			) : (
				<PromptStyleSidebar
					docked={shown === "sidebar"}
					open
					settings={settings}
					width={width}
					onChange={onChange}
					onReset={onReset}
					onClose={onClose}
					onWidthChange={(next) => {
						calls.push({ name: "onWidthChange", width: next });
						setWidth(next);
					}}
				/>
			)}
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
		show: (next: Shown) => show(next),
		calls: () => [...calls],
	};
};
