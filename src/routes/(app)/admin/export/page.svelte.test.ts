import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

const remote = vi.hoisted(() => ({
	list: [] as unknown[],
	result: undefined as { requested: boolean } | undefined,
}));
vi.mock("#lib/remote/export.remote.ts", () => ({
	exportContents: () =>
		Promise.resolve([
			{ key: "core/protocols", label: "Protocols" },
			{ key: "builtin:people/people", label: "People" },
		]),
	instanceExports: () => Promise.resolve(remote.list),
	requestInstanceExport: {
		method: "POST",
		action: "?/remote=export",
		pending: 0,
		fields: { allIssues: () => [] },
		enhance: () => ({ method: "POST", action: "?/remote=export" }),
		get result() {
			return remote.result;
		},
	},
}));

beforeEach(() =>
	setContextProvider(() => ({
		locale: "en",
		sources: [0],
		epoch: 0,
		timeZone: "Europe/Berlin",
	})),
);
afterEach(() => {
	setContextProvider(() => undefined);
	remote.list = [];
	remote.result = undefined;
});

const entry = (state: string, extra: object = {}) => ({
	id: `00000000-0000-7000-8000-${state.padEnd(12, "0").slice(0, 12)}`,
	state,
	requestedBy: "Ada",
	requestedAt: Temporal.Instant.from("2026-12-23T08:00:00Z"),
	expiresAt: null,
	size: null,
	...extra,
});

it("says what an export holds, and that there is none yet", async () => {
	const screen = await render(Page);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Data export" }))
		.toBeVisible();
	await expect
		.element(screen.getByRole("listitem").filter({ hasText: "People" }))
		.toBeVisible();
	await expect.element(screen.getByText("No exports yet.")).toBeVisible();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("lists the exports with their states, and offers only a ready one for download", async () => {
	remote.list = [
		entry("ready", {
			size: 2048,
			expiresAt: Temporal.Instant.from("2026-12-24T08:00:00Z"),
		}),
		entry("downloaded", { requestedBy: null }),
		entry("failed"),
	];
	const screen = await render(Page);
	const rows = screen.getByRole("row");
	await expect.element(rows.nth(1)).toMatchTextContent(/Ready/);
	await expect.element(rows.nth(1)).toMatchTextContent(/2,048 byte/);
	await expect.element(rows.nth(2)).toMatchTextContent(/Deleted account/);
	await expect.element(rows.nth(3)).toMatchTextContent(/Failed/);
	const buttons = screen.getByRole("button", { name: "Download" });
	expect(buttons.elements()).toHaveLength(1);
	const form = buttons.element().closest("form")!;
	expect(form.method).toBe("post");
	expect(form.getAttribute("action")).toMatch(/\/admin\/export\/.+\/download$/);
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("reports whether an export was requested or one is already active", async () => {
	remote.result = { requested: true };
	const first = await render(Page);
	await expect
		.element(first.getByRole("status"))
		.toMatchTextContent(/The export was requested./);
	await first.unmount();
	remote.result = { requested: false };
	const second = await render(Page);
	await expect
		.element(second.getByRole("status"))
		.toMatchTextContent(/already waiting or running/);
});
