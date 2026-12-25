import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import { expectNoAxeViolations } from "../../../helpers/axe.ts";
import { forEachPointer } from "../../../helpers/pointer.ts";
import client from "./client.ts";
import Hello from "./Hello.svelte";

let locale = "en";
beforeEach(() =>
	setContextProvider(() => ({ locale, sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

it("registers the page as public", () => {
	const routes: unknown[][] = [];
	const ui = { route: (...args: unknown[]) => routes.push(args) };
	client.setup({ ui } as never);
	expect(routes).toEqual([
		["/hello", Hello, expect.objectContaining({ public: true })],
	]);
});

it("shows the plugin's own messages in the page's language", async () => {
	await forEachPointer(async () => {
		for (const [language, title] of [
			["en", "Official sample"],
			["de", "Offizielles Beispiel"],
		] as const) {
			locale = language;
			const screen = await render(Hello);
			await expect
				.element(screen.getByRole("heading", { level: 1 }))
				.toHaveTextContent(title);
			await expectNoAxeViolations();
			await screen.unmount();
		}
	});
});
