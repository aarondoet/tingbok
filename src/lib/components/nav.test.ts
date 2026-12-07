import { expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { isCurrent, mainNav } from "./nav.ts";

useLocale("en");

it("marks the start page as current only on itself", () => {
	expect(mainNav("/")).toEqual([{ label: "Home", href: "/", current: true }]);
	expect(mainNav("/elsewhere")[0]!.current).toBe(false);
});

it("marks a section as current on its own pages and below", () => {
	expect(isCurrent("/protocols", "/protocols")).toBe(true);
	expect(isCurrent("/protocols", "/protocols/42")).toBe(true);
	expect(isCurrent("/protocols", "/protocols-archive")).toBe(false);
	expect(isCurrent("/", "/protocols")).toBe(false);
});

it("appends the navigation entries of plugins after the core entries", () => {
	expect(
		mainNav("/x/builtin/todos", [{ label: "Todos", href: "/x/builtin/todos" }]),
	).toEqual([
		{ label: "Home", href: "/", current: false },
		{ label: "Todos", href: "/x/builtin/todos", current: true },
	]);
});
