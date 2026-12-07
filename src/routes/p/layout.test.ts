/** Server rendering of the public layout: the sign-in link and the title are in the response. */
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Layout from "./+layout.svelte";

const state = vi.hoisted(() => ({
	page: {
		data: {} as { title?: () => string; user?: { name: string } | null },
		url: new URL("http://localhost/p/x/builtin/todos/hello"),
	},
}));
vi.mock("$app/state", () => state);

useLocale("en");

const children = createRawSnippet(() => ({ render: () => "<h1>Hello</h1>" }));

it("renders the public frame for a visitor: the skip link, the sign-in link and the title", () => {
	state.page.data = { title: () => "Hello", user: null };
	const { head, body } = render(Layout, { props: { children } as never });
	expect(head).toContain("<title>Hello · Tingbok</title>");
	expect(body).toContain('href="#main"');
	expect(body).toContain("Sign in");
	expect(body).toContain('id="main"');
	expect(body).toContain("<h1>Hello</h1>");
});

it("renders an untitled page for a signed-in user without the sign-in link", () => {
	state.page.data = { user: { name: "Ida" } };
	const { body } = render(Layout, { props: { children } as never });
	expect(body).not.toContain("Sign in");
	expect(body).toContain("<h1>Hello</h1>");
});
