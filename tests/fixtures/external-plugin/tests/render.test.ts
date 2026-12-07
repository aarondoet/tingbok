import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import { render } from "svelte/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../i18n.gen.js", () => {
	const texts: Record<string, string> = {
		title: "Sample",
		description: "A sample plugin built outside the repository.",
		permission_greet: "Greet",
		greet_button: "Say hello",
	};
	return {
		m: Object.fromEntries(
			Object.entries(texts).map(([key, text]) => [
				key,
				Object.assign(() => text, { key, parts: () => [text] }),
			]),
		),
	};
});

describe("Sample", () => {
	// The host sets the locale in its layout; a plugin under test sets it itself.
	beforeAll(() => {
		setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
	});

	it("renders the plugin's texts and the SDK's own texts through the testkit preset", async () => {
		const { default: Sample } = await import("../Sample.svelte");
		const { body } = render(Sample);
		expect(body).toContain("Sample");
		expect(body).toContain("Say hello");
		// The pagination's name comes from the SDK's catalogue (`ui_pagination`).
		expect(body).toContain('aria-label="Pagination"');
	});
});
