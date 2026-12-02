import { expect, test } from "./test.ts";

test(
	"Temporal values cross a remote function in both directions",
	{ tag: ["@smoke"] },
	async ({ page }) => {
		await page.goto("/test/temporal");
		const value = (key: string) => page.locator(`dd[data-key="${key}"]`);
		await expect(value("types")).toHaveText(
			"Array Instant,PlainDate,PlainDateTime,Duration",
		);
		await expect(value("instant")).toHaveText("Instant 2026-10-25T00:30:00Z");
		await expect(value("plainDate")).toHaveText("PlainDate 2026-03-29");
		await expect(value("plainDateTime")).toHaveText(
			"PlainDateTime 2026-03-29T02:30:00",
		);
		await expect(value("duration")).toHaveText("Duration PT1H");
		await expect(value("nextDay")).toHaveText("PlainDate 2026-03-30");
		await expect(value("inBerlin")).toHaveText(
			"ZonedDateTime 2026-10-25T02:30:00+02:00[Europe/Berlin]",
		);
		await expect(value("later")).toHaveText("Instant 2026-10-25T01:30:00Z");
		await expect(value("server")).toHaveText("PlainTime 12:00:00");
	},
);
