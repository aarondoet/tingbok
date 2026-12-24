import { isRedirect } from "@sveltejs/kit";
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";
import { load as loadServer } from "./+page.server.ts";
import { load } from "./+page.ts";

useLocale("en");

const serverData = (query: string, user?: App.Locals["user"]) =>
	loadServer({
		locals: { user } as App.Locals,
		url: new URL(`http://localhost/login${query}`),
	} as never);

describe("the sign-in page's data", () => {
	it("keeps a same-site return path and names the problem", () => {
		expect(serverData("?redirect=%2Fprotocols&error=rate-limited")).toEqual({
			redirect: "/protocols",
			problem: "rate-limited",
		});
		expect(
			serverData("?redirect=https%3A%2F%2Fevil.example&error=access_denied"),
		).toEqual({
			redirect: "/",
			problem: "failed",
		});
		expect(serverData("")).toEqual({ redirect: "/", problem: undefined });
	});

	it("sends someone already signed in straight on", () => {
		let thrown: unknown;
		try {
			serverData("?redirect=%2Fprotocols", {
				id: "u1",
				name: "Ida",
				email: "ida@example.org",
				locale: "en",
				groups: new Set(),
			});
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown) && thrown).toMatchObject({
			status: 303,
			location: "/protocols",
		});
	});

	it("gives the page its title", () => {
		const data = load({
			data: { redirect: "/", problem: undefined },
		} as never) as {
			title: () => string;
		};
		expect(data.title()).toBe("Sign in");
	});
});

describe("the sign-in page on the server", () => {
	const html = (
		problem?:
			| "failed"
			| "rate-limited"
			| "session-ended"
			| "session-expired"
			| "signed-out",
	) =>
		render(Page, {
			props: { data: { redirect: "/protocols", problem } } as never,
		}).body.replaceAll(/<!--.*?-->/g, "");

	it("is a plain form post that starts signing in, without JavaScript", () => {
		const body = html();
		expect(body).toMatch(/<h1 [^>]*>Sign in<\/h1>/);
		expect(body).toMatch(
			/<form method="post" action="\/auth\/sign-in"><input type="hidden" name="redirect" value="\/protocols"\/?>\s*<button[^>]*>Sign in<\/button><\/form>/,
		);
		expect(body).not.toContain('role="alert"');
	});

	it("explains a failed or rate-limited attempt, and an ended session", () => {
		expect(html("failed")).toContain("Signing in did not work.");
		expect(html("rate-limited")).toContain("Too many sign-in attempts.");
		expect(html("session-ended")).toContain("no longer confirms your account");
		expect(html("session-expired")).toContain("could not be reached");
		expect(html("signed-out")).toContain("Your session has ended. Sign in");
	});
});
