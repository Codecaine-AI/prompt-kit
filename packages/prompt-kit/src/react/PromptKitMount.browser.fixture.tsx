/**
 * The mount entry in a real React 19 host, for its browser check: a probe
 * view with a live Subscription, a stream Mount with its own listener, and a
 * host slot. `window.__host` drives mount, update and unmount, and reads
 * the leak counts.
 */
import { Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Metric, Queue, Schema, Stream } from "effect";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { HostSlot } from "../mount/HostSlot";
import { PromptKitMount } from "./PromptKitMount";

const ProbeMessage = UiSchema.TaggedEnum({ Ticked: {}, ClickedProbe: {}, MovedPointer: { x: Schema.Number } });
const ProbeEvents = UiSchema.TaggedEnum({ Pressed: { label: Schema.String } });

const TrackPointer = Mount.makeStream("TrackPointer", {}, (node: HTMLElement) =>
	Stream.callback<number>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const listener = (event: PointerEvent) => void Queue.offerUnsafe(queue, event.clientX);
				node.addEventListener("pointermove", listener);
				return listener;
			}),
			(listener) => Effect.sync(() => node.removeEventListener("pointermove", listener)),
		),
	),
);

const MountProbe = Html.component({
	name: "MountProbe",
	props: Schema.Struct({ label: Schema.String }),
	model: Schema.Struct({ ticks: Schema.Number, presses: Schema.Number }),
	message: ProbeMessage,
	events: ProbeEvents,
}).make({
	init: () => ({ ticks: 0, presses: 0 }),
	update: {
		Ticked: ($) => $.evolve({ ticks: (n) => n + 1 }),
		ClickedProbe: ($) => $.evolve({ presses: (n) => n + 1 }).emit(ProbeEvents.Pressed({ label: $.props.label })),
		MovedPointer: ($) => $.model,
	},
	subscriptions: () => [Subscription.make("heartbeat", null, () => Stream.tick("50 millis").pipe(Stream.as(ProbeMessage.Ticked())))],
	view: (h, model) =>
		h.div.attr("data-testid", "probe").onMount(TrackPointer({}).pipe(Mount.map((x) => ProbeMessage.MovedPointer({ x })))).children(
			h.button.attr("type", "button").attr("data-testid", "press").on("click", ProbeMessage.ClickedProbe()).children(`${h.props.label} · ${model.presses}`),
			h.span.attr("data-testid", "ticks").children(String(model.ticks)),
			h.div.attr("data-testid", "slot").onMount(HostSlot({ name: "extra" })),
		),
});

const probeView = { component: MountProbe, props: Schema.Struct({ label: Schema.String }) };
const probe = (globalThis as unknown as { __probe: { fiberMetrics: Metric.FiberRuntimeMetricsService; exclude: (t: EventTarget) => void } }).__probe;

// The view needs no host services. The fiber counter goes in through the Layer, so it sees the view's fibers.
const layer = Layer.succeed(Metric.FiberRuntimeMetrics, probe.fiberMetrics);

type Shown = { readonly label: string } | null;
let show: (next: Shown) => void = () => {};
const events: Array<string> = [];

function Host() {
	const [shown, setShown] = useState<Shown>(null);
	show = setShown;
	return shown === null ? null : (
		<PromptKitMount
			view={probeView}
			props={{ label: shown.label }}
			layer={layer}
			onEvent={(event) => events.push(`${event._tag}:${event.label}`)}
			slots={{ extra: <em data-testid="react-slot">React content for {shown.label}</em> }}
		/>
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
		mount: (label: string) => show({ label }),
		update: (label: string) => show({ label }),
		unmount: () => show(null),
		events: () => [...events],
	};
};
