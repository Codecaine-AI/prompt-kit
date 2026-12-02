/**
 * The browser-check page. It installs the leak probes, loads the design
 * system and the studio's styles, then runs the fixture that ?fixture= names:
 * a `*.browser.fixture.ts(x)` module under src/, whose default export gets #root.
 */
import "./probes";
import "@codecaine-ai/design-system/fonts.css";
import "@codecaine-ai/design-system/tokens.css";
import "@codecaine-ai/design-system/host-contract.css";
import "@codecaine-ai/design-system/layout.css";
import "./index.css";

const fixtures = import.meta.glob<{ default: (root: HTMLElement) => void | Promise<void> }>("../src/**/*.browser.fixture.{ts,tsx}");
const name = new URL(window.location.href).searchParams.get("fixture") ?? "";
const load = fixtures[`../src/${name}`];
const root = document.getElementById("root");
if (load === undefined || root === null) {
	document.body.dataset["fixtureError"] = `No fixture ${name}`;
} else {
	await (await load()).default(root);
	document.body.dataset["fixtureReady"] = "";
}
