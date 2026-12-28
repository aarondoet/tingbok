import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import client from "./client.ts";
import Downloads from "./Downloads.svelte";

const ID = "tingbok:office-export" as PluginId;
const ROOT = "/api/v1/plugins/tingbok/office-export/protocols/bm-1";

let locale = "en";
beforeEach(() => {
	locale = "en";
	setContextProvider(() => ({ locale, sources: [0], epoch: 0 }));
});
afterEach(() => setContextProvider(() => undefined));

async function links(canReadInternal: boolean) {
	const screen = await render(Provide, {
		props: {
			scope: ID,
			target: Downloads,
			props: {
				protocolId: "p1",
				typeId: "t1",
				slug: "bm-1",
				status: "draft",
				canReadInternal,
			},
		},
	});
	return [...screen.container.querySelectorAll("a")].map((link) => [
		link.textContent.trim(),
		link.getAttribute("href"),
	]);
}

it("adds the downloads beside those of the app", () => {
	const added: unknown[][] = [];
	const ui = { slot: (...args: unknown[]) => added.push(args) };
	client.setup({ ui } as never);
	expect(added).toEqual([["protocol.downloads", Downloads]]);
});

it("links to the public version in both formats", async () => {
	await forEachPointer(async () => {
		expect(await links(false)).toEqual([
			["Download for Word", `${ROOT}/export.docx`],
			["Download for LibreOffice", `${ROOT}/export.odt`],
		]);
		await expectNoAxeViolations();
	});
});

it("links to the internal version for who may read it, in the language of the page", async () => {
	locale = "de";
	expect(await links(true)).toEqual([
		["Für Word herunterladen", `${ROOT}/export.docx`],
		[
			"Interne Fassung für Word herunterladen",
			`${ROOT}/export.docx?version=internal`,
		],
		["Für LibreOffice herunterladen", `${ROOT}/export.odt`],
		[
			"Interne Fassung für LibreOffice herunterladen",
			`${ROOT}/export.odt?version=internal`,
		],
	]);
	await expectNoAxeViolations();
});
