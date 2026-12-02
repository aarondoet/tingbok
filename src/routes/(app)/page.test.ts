import { render } from "svelte/server";
import { expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";
import { load } from "./+page.ts";

useLocale("en");

it("gives the start page its title", () => {
	const data = load({} as never) as { title: () => string };
	expect(data.title()).toBe("Home");
});

it("renders its heading on the server", () => {
	const { body } = render(Page);
	expect(body.replaceAll(/<!--.*?-->/g, "")).toMatch(/<h1 [^>]*>Home<\/h1>/);
});
