import { describe, expect, it } from "vitest";
import { HTTP_ENDPOINTS, isHttpEndpoint } from "./auth.ts";

describe("isHttpEndpoint", () => {
	it("serves only the provider's callback", () => {
		expect(HTTP_ENDPOINTS).toEqual(["/callback/:id"]);
		expect(isHttpEndpoint("/callback/oidc")).toBe(true);
		for (const path of [
			"/callback",
			"/callback/",
			"/callback/oidc/",
			"/callback/oidc/x",
			"/sign-in/social",
			"/get-session",
			"/ok",
		]) {
			expect(isHttpEndpoint(path), path).toBe(false);
		}
	});

	it("matches fixed segments exactly and a `:name` segment to any non-empty one", () => {
		const endpoints = ["/reset-password/:token", "/list-sessions"];
		expect(isHttpEndpoint("/reset-password/abc", endpoints)).toBe(true);
		expect(isHttpEndpoint("/list-sessions", endpoints)).toBe(true);
		expect(isHttpEndpoint("/reset-password/", endpoints)).toBe(false);
		expect(isHttpEndpoint("/reset-password", endpoints)).toBe(false);
		expect(isHttpEndpoint("/list-sessions/x", endpoints)).toBe(false);
		expect(isHttpEndpoint("/List-sessions", endpoints)).toBe(false);
	});
});
