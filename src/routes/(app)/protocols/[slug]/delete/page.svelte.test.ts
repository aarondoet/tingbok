import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

const refusals = vi.hoisted(() => [] as { message: string }[]);
vi.mock("#lib/remote/protocols.remote.ts", () => {
	const field = (name: string) => ({
		as: (type: string, value: string) => ({ type, name, value }),
	});
	const remove = {
		pending: 0,
		fields: {
			allIssues: () => refusals,
			protocolId: field("protocolId"),
			version: field("version"),
			confirmed: field("confirmed"),
		},
		enhance: () => ({ method: "POST", action: "?/remote=remove" }),
		preflight(this: unknown) {
			return this;
		},
	};
	return { remove };
});

useLocale("en");

const data = {
	id: "5c7e4d2a-0000-4000-8000-000000000001",
	slug: "board-2026-12-24",
	version: 4,
	typeName: "Board",
	date: "2026-12-24",
	publishing: false,
	title: () => "Delete Board, 2026-12-24?",
};

describe("the confirmation page of deleting a protocol", () => {
	it("says what is lost and posts the confirmed deletion, with a way back", async () => {
		const screen = await render(Page, { data } as never);
		await expect
			.element(
				screen.getByRole("heading", {
					level: 1,
					name: "Delete Board, 2026-12-24?",
				}),
			)
			.toBeVisible();
		await expect
			.element(screen.getByText("This cannot be undone.", { exact: false }))
			.toBeVisible();
		const form = screen
			.getByRole("button", { name: "Delete protocol" })
			.element()
			.closest("form")!;
		expect(Object.fromEntries(new FormData(form))).toEqual({
			protocolId: data.id,
			version: "4",
			confirmed: "yes",
		});
		await expect
			.element(screen.getByRole("link", { name: "Back to the protocol" }))
			.toHaveAttribute("href", "/protocols/board-2026-12-24");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says why the deletion was refused", async () => {
		refusals.push({ message: "It is under a legal hold." });
		const screen = await render(Page, { data } as never);
		refusals.length = 0;
		await expect
			.element(screen.getByText("It is under a legal hold."))
			.toBeVisible();
	});

	it("offers no deletion while the protocol is being published", async () => {
		const screen = await render(Page, {
			data: { ...data, publishing: true },
		} as never);
		await expect
			.element(
				screen.getByText("This protocol is being published.", { exact: false }),
			)
			.toBeVisible();
		expect(
			screen.getByRole("button", { name: "Delete protocol" }).query(),
		).toBeNull();
	});
});
