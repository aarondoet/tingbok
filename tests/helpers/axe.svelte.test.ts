import { describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "./axe.ts";

describe("expectNoAxeViolations", () => {
	it("passes accessible markup", async () => {
		document.body.innerHTML = '<button type="button">Save</button>';
		await expectNoAxeViolations();
	});

	it("fails on a violation and names the rule", async () => {
		document.body.innerHTML = '<button type="button"></button>';
		await expect(expectNoAxeViolations()).rejects.toThrow(/button-name/);
		document.body.innerHTML = "";
	});
});
