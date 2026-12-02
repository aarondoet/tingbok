import { render } from "svelte/server";
import { afterEach, expect, it, vi } from "vitest";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import LanguagePicker from "./LanguagePicker.svelte";

// The remote form outside a request: a stand-in with the same shape.
vi.mock("#lib/remote/locale.remote.ts", () => {
	// Spread onto <form>: only method and action are enumerable, like the real form object.
	const form = Object.defineProperty(
		{ method: "POST", action: "?/remote=locale" },
		"fields",
		{
			value: {
				locale: {
					as: () => ({ name: "locale" }),
					issues: () => [{ message: "Diese Sprache ist nicht verfügbar." }],
				},
			},
		},
	);
	return {
		setLocale: Object.defineProperty({}, "preflight", { value: () => form }),
	};
});

afterEach(() => setContextProvider(() => undefined));

it("renders a plain form post on the server, without JavaScript", () => {
	setContextProvider(() => ({ locale: "de", sources: [0], epoch: 0 }));
	const body = render(LanguagePicker, {
		props: {
			languages: [
				{ locale: "de", label: "Deutsch 100 %" },
				{ locale: "en", label: "English (Englisch) 100 %" },
			],
			current: "en",
		},
	}).body.replaceAll(/<!--.*?-->/g, "");
	expect(body).toMatch(/<form method="POST" action="\?\/remote=locale">/);
	expect(body).toContain(">Sprache</label>");
	expect(body).toMatch(/<option value="en" selected/);
	expect(body).toContain(
		'<p role="alert">Diese Sprache ist nicht verfügbar.</p>',
	);
	expect(body).toContain("Sprache ändern</button>");
});
