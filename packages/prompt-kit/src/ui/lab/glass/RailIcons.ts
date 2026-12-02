/**
 * The rail's two Nucleo UI outline glyphs, adapted from the workspace
 * reference library:
 * icons/nucleo/nucleo_ui/outline/school-education/18px_book-open.svg
 * icons/nucleo/nucleo_ui/outline/design-development/18px_brackets-curly.svg
 * Both are decorative: the button around them carries the name.
 */
import type { Html } from "@effect/ui/html";

export interface RailIconOptions {
	/** Width and height in px. Default 16. */
	readonly size?: number | undefined;
}

const Glyph = <M>(h: Html.H<M>, paths: ReadonlyArray<string>, options: RailIconOptions) => {
	const size = String(options.size ?? 16);
	return h.svg
		.attrs({
			width: size,
			height: size,
			viewBox: "0 0 18 18",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "1.5",
			"stroke-linecap": "round",
			"stroke-linejoin": "round",
			"aria-hidden": "true",
		})
		.children(...paths.map((d, index) => h.path.key(String(index)).attr("d", d)));
};

const CONTEXT_PATHS = [
	"M9,15.051c.17,0,.339-.045,.494-.134,.643-.371,1.732-.847,3.141-.845,.899,.001,1.667,.197,2.27,.435,.648,.255,1.344-.24,1.344-.937V4.487c0-.354-.181-.68-.486-.86-.637-.376-1.726-.863-3.14-.863-1.89,0-3.198,.872-3.624,1.182",
	"M9,15.051c-.17,0-.339-.045-.494-.134-.643-.371-1.732-.847-3.141-.845-.899,.001-1.667,.197-2.27,.435-.648,.255-1.344-.237-1.344-.933,0-2.593,0-7.472,0-9.09,0-.354,.181-.676,.486-.856,.637-.376,1.726-.863,3.14-.863,1.89,0,3.198,.872,3.624,1.182h0s0,11.104,0,11.104Z",
];

const STATE_PATHS = [
	"M6.25,15.25h-1c-1.105,0-2-.895-2-2v-2.625c0-.897-.728-1.625-1.625-1.625,.897,0,1.625-.728,1.625-1.625v-2.625c0-1.105,.895-2,2-2h1",
	"M11.75,15.25h1c1.105,0,2-.895,2-2v-2.625c0-.897,.728-1.625,1.625-1.625-.897,0-1.625-.728-1.625-1.625v-2.625c0-1.105-.895-2-2-2h-1",
];

/** The CONTEXT view's glyph: an open book. */
export const ContextIcon = <M>(h: Html.H<M>, options: RailIconOptions = {}) => Glyph(h, CONTEXT_PATHS, options);

/** The STATE view's glyph: curly brackets. */
export const StateIcon = <M>(h: Html.H<M>, options: RailIconOptions = {}) => Glyph(h, STATE_PATHS, options);
