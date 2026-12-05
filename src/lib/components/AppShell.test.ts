/** Server rendering of the shell: navigation and menu are plain HTML that works without JavaScript. */
import { render } from "svelte/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import Harness from "../../../tests/fixtures/ui/AppShellHarness.svelte";

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const html = (props = {}) =>
	render(Harness, { props }).body.replaceAll(/<!--.*?-->/g, "");

it("renders real links, a details menu and the main landmark", () => {
	const body = html();
	expect(body).toMatch(
		/^<div [^>]*><a href="#main" class="sr-only [^"]*">Skip to main content<\/a>\s*<header [^>]*>[\s\S]*<nav aria-label="Main"[^>]*>[\s\S]*<a href="#protocols" aria-current="page"[\s\S]*<details [^>]*><summary [^>]*>[\s\S]*<span>Menu<\/span><\/summary>[\s\S]*<aside aria-label="Administration"[\s\S]*<\/header>[\s\S]*<aside aria-label="Administration"[^>]*>[\s\S]*<main id="main" tabindex="-1"[^>]*><div [^>]*><h1>Protocols<\/h1><\/div><\/main>[\s\S]*<footer [^>]*><span>Version 1\.0\.0<\/span><\/footer>/,
	);
	expect(body).not.toMatch(/<details[^>]* open/);
});

it("leaves out the optional parts", () => {
	const body = html({ withExtras: false });
	expect(body).not.toContain("<aside");
	expect(body).not.toContain("<footer");
	expect(body).toContain('<a href="#dashboard"');
});
