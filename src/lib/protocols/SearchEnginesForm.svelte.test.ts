import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import SearchEnginesForm from "./SearchEnginesForm.svelte";

vi.mock("#lib/remote/seo.remote.ts", () => ({
	setIndexing: {
		method: "POST",
		action: "?/remote=setIndexing",
		fields: {
			protocolId: {
				as: (type: string, value: string) => ({
					type,
					name: "protocolId",
					value,
				}),
			},
			indexing: { as: () => ({ name: "n:indexing" }) },
		},
	},
}));

useLocale("en");

const base = {
	protocolId: "p1",
	own: "inherit" as const,
	effective: "index" as const,
	source: "instance" as const,
	anonymousRead: true,
};

describe("the Search engines form", () => {
	it("shows the effective state with its source, the three choices and the saved note", async () => {
		const screen = await render(SearchEnginesForm, { ...base, saved: true });
		await expect
			.element(screen.getByText(/Indexing: Allowed \(instance default\)/))
			.toBeVisible();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The search engine setting was saved.");
		await expect
			.element(screen.getByRole("radio", { name: "Like the meeting type" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("radio", { name: "Allow indexing" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("radio", { name: "Hide from search engines" }))
			.toBeVisible();
		await expect
			.element(screen.getByText(/does not allow anonymous reading/))
			.not.toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes();
	});

	it.each([
		["type", "meeting type setting"],
		["protocol", "this protocol's setting"],
		["plugin", "set by a plugin"],
	] as const)(
		"names a %s as the source of a hidden page and warns without anonymous reading",
		async (source, text) => {
			const screen = await render(SearchEnginesForm, {
				...base,
				own: "noindex",
				effective: "noindex",
				source,
				anonymousRead: false,
			});
			await expect
				.element(screen.getByText(new RegExp(`Indexing: Hidden \\(${text}\\)`)))
				.toBeVisible();
			await expect
				.element(
					screen.getByRole("radio", { name: "Hide from search engines" }),
				)
				.toBeChecked();
			await expect
				.element(screen.getByText(/does not allow anonymous reading/))
				.toBeVisible();
		},
	);

	it("selects a choice when it is clicked", async () => {
		const screen = await render(SearchEnginesForm, base);
		await screen.getByRole("radio", { name: "Allow indexing" }).click();
		await expect
			.element(screen.getByRole("radio", { name: "Allow indexing" }))
			.toBeChecked();
	});
});
