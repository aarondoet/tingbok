import { describe, expect, it } from "vitest";
import {
	CONFIRM_PROBLEMS,
	confirmPath,
	confirmProblem,
	loginPath,
	loginProblem,
	returnPath,
} from "./redirect.ts";

describe("returnPath", () => {
	it("keeps a same-site path with its query and fragment", () => {
		expect(returnPath("/protocols?type=board#latest")).toBe(
			"/protocols?type=board#latest",
		);
		expect(returnPath("/")).toBe("/");
	});

	it("refuses anything that could lead to another site", () => {
		for (const value of [
			"https://evil.example/",
			"//evil.example/",
			"/\\evil.example/",
			"/\t/evil.example/",
			"/\n/evil.example/",
			"javascript:alert(1)",
			"protocols",
			"",
			undefined,
			null,
			42,
		]) {
			expect(returnPath(value)).toBe("/");
		}
	});

	it("normalises dot segments without leaving the site", () => {
		expect(returnPath("/a/../../b")).toBe("/b");
	});
});

describe("loginPath", () => {
	it("leads to the sign-in page with where to return and what went wrong", () => {
		expect(loginPath("/")).toBe("/login");
		expect(loginPath("/", "failed")).toBe("/login?error=failed");
		expect(loginPath("/a?b=c", "rate-limited")).toBe(
			"/login?redirect=%2Fa%3Fb%3Dc&error=rate-limited",
		);
	});
});

describe("loginProblem", () => {
	it("tells a rate limit from any other failure", () => {
		expect(loginProblem(null)).toBeUndefined();
		expect(loginProblem("")).toBeUndefined();
		expect(loginProblem("rate-limited")).toBe("rate-limited");
		expect(loginProblem("session-ended")).toBe("session-ended");
		expect(loginProblem("session-expired")).toBe("session-expired");
		expect(loginProblem("signed-out")).toBe("signed-out");
		expect(loginProblem("access_denied")).toBe("failed");
	});
});

describe("confirmPath", () => {
	it("leads to the page for confirming a step with where to return and what went wrong", () => {
		expect(confirmPath("/a?b=c")).toBe("/confirm?redirect=%2Fa%3Fb%3Dc");
		expect(confirmPath("/", "not-fresh")).toBe(
			"/confirm?redirect=%2F&error=not-fresh",
		);
	});
});

describe("confirmProblem", () => {
	it("knows the problems and takes anything else for a failure", () => {
		expect(confirmProblem(null)).toBeUndefined();
		expect(confirmProblem("")).toBeUndefined();
		for (const problem of CONFIRM_PROBLEMS) {
			expect(confirmProblem(problem)).toBe(problem);
		}
		expect(confirmProblem("access_denied")).toBe("failed");
	});
});
