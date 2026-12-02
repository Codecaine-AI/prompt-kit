/**
 * The React `PromptStyleSidebar` that hosts imported before the flip: the old
 * props, over the Effect UI sidebar (src/ui/style/PromptStyleSidebar.ts)
 * through the one mount entry. The host still owns the settings, the width
 * and the visibility: each request of the sidebar calls its callback.
 *
 * Wave 5 deletes this file with the mount entry.
 */
import { Layer } from "effect";
import { useMemo, useRef } from "react";
import type { PromptStyleSettings } from "../ui/style/prompt-style-settings";
import {
	PromptStyleSidebar as PromptStyleSidebarView,
	PromptStyleSidebarProps as PromptStyleSidebarViewProps,
	type PromptStyleSidebarEvents,
} from "../ui/style/PromptStyleSidebar";
import { PromptKitMount } from "./PromptKitMount";

export {
	clampPromptStyleSidebarWidth,
	PROMPT_STYLE_SIDEBAR_DEFAULT_WIDTH,
	PROMPT_STYLE_SIDEBAR_MAX_WIDTH,
	PROMPT_STYLE_SIDEBAR_MIN_WIDTH,
} from "../ui/style/PromptStyleSidebar";

export interface PromptStyleSidebarProps {
	docked: boolean;
	onChange: (next: PromptStyleSettings) => void;
	onClose: () => void;
	onReset: () => void;
	onWidthChange: (width: number) => void;
	open: boolean;
	settings: PromptStyleSettings;
	width: number;
}

const view = { component: PromptStyleSidebarView, props: PromptStyleSidebarViewProps };
// The sidebar needs no service from its host.
const layer = Layer.empty;

export function PromptStyleSidebar(props: PromptStyleSidebarProps) {
	const latest = useRef(props);
	latest.current = props;
	const { docked, open, settings, width } = props;
	const encoded = useMemo(() => ({ docked, open, settings, width }), [docked, open, settings, width]);
	const onEvent = useRef((event: PromptStyleSidebarEvents) => {
		switch (event._tag) {
			case "RequestedSettings":
				return latest.current.onChange(event.settings);
			case "RequestedReset":
				return latest.current.onReset();
			case "RequestedClose":
				return latest.current.onClose();
			case "RequestedWidth":
				return latest.current.onWidthChange(event.width);
		}
	}).current;
	return <PromptKitMount view={view} props={encoded} layer={layer} onEvent={onEvent} />;
}
