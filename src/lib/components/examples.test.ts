/**
 * Server rendering of the shell components' gallery examples (the browser tests cover the client
 * build).
 */
import type { Component } from "svelte";
import { render } from "svelte/server";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import LanguagePickerExample from "./LanguagePicker.example.svelte";
import NavbarExample from "./Navbar.example.svelte";
import SidebarExample from "./Sidebar.example.svelte";
import ThemeToggleExample from "./ThemeToggle.example.svelte";

// The remote form outside a request: a stand-in with the same shape.
vi.mock("#lib/remote/locale.remote.ts", () => ({
	setLocale: {
		method: "POST",
		action: "?/remote=locale",
		fields: { locale: { as: () => ({ name: "locale" }), issues: () => [] } },
	},
}));

const html = (example: Component) =>
	render(example).body.replaceAll(/<!--.*?-->/g, "");

useLocale("en");

describe("server rendering", () => {
	it.each([
		[
			"Navbar",
			NavbarExample,
			/<nav aria-label="Main"[^>]*><ul [^>]*items-center[\s\S]*<a href="#protocols" aria-current="page"/,
		],
		[
			"Sidebar",
			SidebarExample,
			/<aside aria-label="Administration" class="[^"]*w-48[^"]*"><a href="#types"/,
		],
		["ThemeToggle", ThemeToggleExample, /^<button [^>]*hidden/],
		[
			"LanguagePicker",
			LanguagePickerExample,
			/<form method="POST"[\s\S]*<option value="en" selected[\s\S]*français \(French\) 40 %/,
		],
	])("%s", (_name, example, pattern) => {
		expect(html(example as Component)).toMatch(pattern);
	});
});
