import { isRedirect } from "@sveltejs/kit";
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { CONFIRM_PROBLEMS } from "#lib/server/auth/redirect.ts";
import Page from "./+page.svelte";
import { load as loadServer } from "./+page.server.ts";
import { load } from "./+page.ts";

useLocale("en");

const serverData = (query: string, locals: object = { user: { id: "u1" } }) =>
	loadServer({
		locals,
		url: new URL(`http://localhost/confirm${query}`),
	} as never);

describe("the data of the page for confirming a step", () => {
	it("keeps a same-site return path, and names the problem", () => {
		expect(serverData("?redirect=%2Fx%3Fy%3D1&error=not-fresh")).toEqual({
			redirect: "/x?y=1",
			problem: "not-fresh",
			minutes: 5,
		});
		expect(serverData("?redirect=https%3A%2F%2Fevil.example")).toEqual({
			redirect: "/",
			problem: undefined,
			minutes: 5,
		});
	});

	it("asks somebody without a session to sign in first", () => {
		let thrown: unknown;
		try {
			void serverData("?redirect=%2Fx", {});
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown) && thrown.location).toBe(
			"/login?redirect=%2Fconfirm%3Fredirect%3D%252Fx",
		);
	});

	it("gives the page its title", () => {
		const data = load({ data: { redirect: "/" } } as never) as {
			title: () => string;
		};
		expect(data.title()).toBe("Confirm that it is you");
	});
});

describe("the page on the server", () => {
	const body = (problem?: string) =>
		render(Page, {
			props: {
				data: { redirect: "/x?y=1", minutes: 5, problem },
			} as never,
		}).body.replaceAll(/<!--.*?-->/g, "");

	it("posts the return path to the start of signing in again, without JavaScript", () => {
		const html = body();
		expect(html).toMatch(/<h1 [^>]*>Confirm that it is you<\/h1>/);
		expect(html).toMatch(/<form method="post" action="\/auth\/confirm"/);
		expect(html).toContain('name="redirect" value="/x?y=1"');
		expect(html).toMatch(/<button (?![^>]*type="button")/);
		expect(html).not.toContain('role="alert"');
	});

	it("explains each problem in words of its own", () => {
		const texts = CONFIRM_PROBLEMS.map(
			(problem) =>
				/role="alert"[^>]*>([\s\S]*?)<\/div>/.exec(body(problem))![1],
		);
		expect(new Set(texts).size).toBe(CONFIRM_PROBLEMS.length);
	});
});
