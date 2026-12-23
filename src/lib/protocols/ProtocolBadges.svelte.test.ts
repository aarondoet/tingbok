import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import ProtocolBadges from "./ProtocolBadges.svelte";

useLocale("en");

const badges = [
	{
		label: "Approved on 5 Jan 2027",
		tone: "success" as const,
		link: { href: "/protocols/board-2027-01-05", text: "Board, 2027-01-05" },
	},
	{ label: "Approved version was changed", tone: "warning" as const },
	{ label: "Not yet approved", tone: "neutral" as const },
];

describe("the protocol badges", () => {
	it("lists every badge in a named list, with the link a badge carries", async () => {
		const screen = await render(ProtocolBadges, { badges });
		const list = screen.getByRole("list", { name: "Status" });
		await expect.element(list).toBeInTheDocument();
		expect(screen.getByRole("listitem").elements()).toHaveLength(3);
		await expect
			.element(screen.getByRole("link", { name: "Board, 2027-01-05" }))
			.toHaveAttribute("href", "/protocols/board-2027-01-05");
		expect(screen.container.textContent).toContain(
			"Approved version was changed",
		);
	});

	it("renders nothing without badges", async () => {
		const screen = await render(ProtocolBadges, { badges: [] });
		expect(screen.container.querySelector("ul")).toBeNull();
	});

	it("has no accessibility violations", async () => {
		const screen = await render(ProtocolBadges, { badges });
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
