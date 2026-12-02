import { afterEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import LanguagePicker from "./LanguagePicker.svelte";

// The server's answer to a refused choice: the remote form reports an issue on the field.
vi.mock("#lib/remote/locale.remote.ts", () => ({
	setLocale: {
		method: "POST",
		action: "?/remote=locale",
		fields: {
			locale: {
				as: () => ({ name: "locale" }),
				issues: () => [{ message: "Diese Sprache ist nicht verfügbar." }],
			},
		},
	},
}));

afterEach(() => setContextProvider(() => undefined));

it("shows the server's issues as an alert", async () => {
	setContextProvider(() => ({ locale: "de", sources: [0], epoch: 0 }));
	const screen = await render(LanguagePicker, {
		languages: [{ locale: "de", label: "Deutsch 100 %" }],
		current: "de",
	});
	await expect
		.element(screen.getByRole("alert"))
		.toHaveTextContent("Diese Sprache ist nicht verfügbar.");
});
