import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";
import { load as loadServer } from "./+page.server.ts";
import { load } from "./+page.ts";

useLocale("en");

const serverData = (query: string) =>
	loadServer({ url: new URL(`http://localhost/no-groups${query}`) } as never);

describe("the no-groups page's data", () => {
	it("keeps a same-site return path only", () => {
		expect(serverData("?redirect=%2Fmeetings%3Fx%3D1")).toEqual({
			redirect: "/meetings?x=1",
		});
		expect(serverData("?redirect=https%3A%2F%2Fevil.example")).toEqual({
			redirect: "/",
		});
		expect(serverData("")).toEqual({ redirect: "/" });
	});

	it("gives the page its title", () => {
		const data = load({ data: { redirect: "/" } } as never) as {
			title: () => string;
		};
		expect(data.title()).toBe("No groups received");
	});
});

describe("the no-groups page on the server", () => {
	it("explains the missing groups and links on, without JavaScript", () => {
		const body = render(Page, {
			props: { data: { redirect: "/meetings" } } as never,
		}).body.replaceAll(/<!--.*?-->/g, "");
		expect(body).toMatch(/<h1 [^>]*>No groups received<\/h1>/);
		expect(body).toContain("did not tell Tingbok which groups you belong to");
		expect(body).toMatch(/<a [^>]*href="\/meetings"[^>]*>Continue<\/a>/);
	});
});
