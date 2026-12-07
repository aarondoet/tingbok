import { afterEach, describe, expect, it } from "vitest";
import {
	type Body,
	LOADER,
	loadMessages,
	msg,
	setContextProvider,
} from "./runtime.ts";

afterEach(() => setContextProvider(() => undefined));

describe("loadMessages in the browser", () => {
	const refs = {
		title: [
			[0, "en"],
			[0, "de"],
			[1, "fr"],
		],
		hint: [
			[0, "en"],
			[0, "de"],
		],
	} as const;

	it("loads the files of the page's locale and its fallbacks", async () => {
		const root = document.createElement("html");
		root.lang = "fr";
		root.dataset.i18nSources = "1,0";
		const loaded: string[] = [];
		await loadMessages(
			{ de: "/x.de.js", en: "/x.en.js", fr: "/x.fr.js" },
			{ lazy_hint: refs.hint, lazy_label: refs.title },
			{
				root,
				load: async (url) => {
					loaded.push(url);
					return {
						default: (url.endsWith("fr.js")
							? { lazy_label: [[1, "Libellé"]] }
							: { lazy_hint: [[0, "Hint"]] }) as Record<
							string,
							[number, Body][]
						>,
					};
				},
			},
		);
		expect(loaded).toEqual(["/x.en.js", "/x.fr.js"]);
		const label = msg("lazy_label", [
			[0, "en"],
			[1, "fr"],
		]);
		expect(label({}, { locale: "fr" })).toBe("lazy_label");
		setContextProvider(() => ({ locale: "fr", sources: [1, 0], epoch: 0 }));
		expect(label()).toBe("Libellé");
		expect(msg("lazy_hint", [[0, "en"]])()).toBe("Hint");
	});

	it("defaults to core and the browser's own import", async () => {
		const root = document.createElement("html");
		root.lang = "en";
		const url = `data:text/javascript,${encodeURIComponent('export default { "lazy_data": [[0, "From data"]] };')}`;
		await loadMessages({ en: url }, { lazy_data: [[0, "en"]] }, { root });
		expect(msg("lazy_data", [[0, "en"]])({}, { locale: "en" })).toBe(
			"From data",
		);
		expect((globalThis as Record<symbol, unknown>)[LOADER]).toBe(loadMessages);
	});
});
