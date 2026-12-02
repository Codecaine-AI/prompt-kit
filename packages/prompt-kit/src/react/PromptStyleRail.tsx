/**
 * The React `PromptStyleRail` that hosts imported before the flip: the old
 * props, over the Effect UI rail (src/ui/style/PromptStyleRail.ts) through
 * the one mount entry. The settings cross as Schema-encoded data, and the
 * rail's requests come back as the host's callbacks.
 *
 * Wave 5 deletes this file with the mount entry.
 */
import { Layer } from "effect";
import { useMemo, useRef } from "react";
import type { PromptStyleSettings } from "../ui/style/prompt-style-settings";
import {
	PromptStyleRail as PromptStyleRailView,
	PromptStyleRailProps as PromptStyleRailViewProps,
	type PromptStyleRailEvents,
} from "../ui/style/PromptStyleRail";
import { PromptKitMount } from "./PromptKitMount";

export interface PromptStyleRailProps {
	settings: PromptStyleSettings;
	onChange: (next: PromptStyleSettings) => void;
	onReset: () => void;
	onClose: () => void;
	className?: string | undefined;
}

const view = { component: PromptStyleRailView, props: PromptStyleRailViewProps };
// The rail needs no service from its host.
const layer = Layer.empty;

export function PromptStyleRail(props: PromptStyleRailProps) {
	const latest = useRef(props);
	latest.current = props;
	const { settings, className } = props;
	const encoded = useMemo(
		() => (className === undefined ? { settings } : { settings, className }),
		[settings, className],
	);
	const onEvent = useRef((event: PromptStyleRailEvents) => {
		switch (event._tag) {
			case "RequestedSettings":
				return latest.current.onChange(event.settings);
			case "RequestedReset":
				return latest.current.onReset();
			case "RequestedClose":
				return latest.current.onClose();
		}
	}).current;
	return <PromptKitMount view={view} props={encoded} layer={layer} onEvent={onEvent} />;
}
