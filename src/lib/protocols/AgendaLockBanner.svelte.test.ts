import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import AgendaLockBanner from "./AgendaLockBanner.svelte";

useLocale("en");

const lockedAt = Temporal.Instant.from("2026-12-01T10:00:00Z");

describe("the agenda lock notice", () => {
	it("says since when the agenda is locked, and that its structure cannot change for this user", async () => {
		const screen = await render(AgendaLockBanner, {
			lockedAt,
			override: false,
		});
		await expect
			.element(screen.getByText(/The agenda has been locked since/))
			.toBeInTheDocument();
		expect(screen.container.textContent).toContain(
			"cannot change its headings",
		);
	});

	it("tells a user with the override that they may still change the structure", async () => {
		const screen = await render(AgendaLockBanner, { lockedAt, override: true });
		expect(screen.container.textContent).toContain("you can override the lock");
	});

	it("has no accessibility violations", async () => {
		const screen = await render(AgendaLockBanner, {
			lockedAt,
			override: false,
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
