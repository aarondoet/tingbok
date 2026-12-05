import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

// The verification form as the page sees it, and the navigation of closing the drawer.
const remote = vi.hoisted(() => ({
	result: undefined as unknown,
	submitted: 0,
	navigated: [] as string[],
}));
vi.mock("#lib/remote/audit.remote.ts", () => ({
	verifyAudit: {
		get result() {
			return remote.result;
		},
		pending: 0,
		fields: { allIssues: () => [] },
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			action: "?/remote=verify-audit",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () => {
						remote.submitted++;
						return Object.assign(Promise.resolve(true), {
							updates: () => {},
						});
					},
				});
			},
		}),
		preflight(schema: unknown) {
			void schema;
			return this;
		},
	},
}));
vi.mock("@tingbok/plugin-sdk/ui", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tingbok/plugin-sdk/ui")>()),
	goto: (url: string) => {
		remote.navigated.push(url);
		return Promise.resolve();
	},
}));

useLocale("en");

const at = Temporal.Instant.from("2026-12-05T10:00:00Z");
/** An entry's id: a UUID whose last group is the number. */
const idOf = (seq: number) =>
	`0196c3a4-0000-7000-8000-${String(seq).padStart(12, "0")}`;
const entry = (seq: number, extra: object = {}) => ({
	id: idOf(seq),
	seq,
	at,
	actorKind: "user",
	actorId: "u-1",
	action: "core:meeting-type.access-changed",
	targetKind: "meeting-type",
	targetId: "type-1",
	href: `/admin/audit?entry=${idOf(seq)}`,
	...extra,
});

const links = {
	newest: "/admin/audit",
	clear: "/admin/audit",
	older: "/admin/audit?before=40",
	export: "/admin/audit/export",
	close: "/admin/audit?before=40",
};
const values = { actor: "", action: "", target: "", from: "", to: "" };

const pageData = (extra: object = {}) => ({
	values,
	entries: [
		entry(12),
		entry(11, {
			actorKind: "system",
			actorId: null,
			targetKind: null,
			targetId: null,
			action: "core:bulk.event",
		}),
	],
	selected: undefined,
	links,
	...extra,
});

const selectedEntry = (extra: object = {}) => ({
	seq: 12,
	at,
	actorKind: "user",
	actorId: "u-1",
	action: "core:meeting-type.access-changed",
	targetKind: "meeting-type",
	targetId: "type-1",
	metadata: { before: { public: [] }, after: { public: ["member"] } },
	ip: "192.0.2.7",
	userAgent: "Firefox",
	requestId: "r-1",
	prevHash: "0".repeat(64),
	hash: "f".repeat(64),
	...extra,
});

beforeEach(() => {
	setContextProvider(() => ({
		locale: "en",
		sources: [0],
		epoch: 0,
		timeZone: "Europe/Berlin",
	}));
	remote.result = undefined;
	remote.navigated = [];
});

describe("the audit viewer", () => {
	it("filters, lists the entries newest first, links to the older ones and is accessible", async () => {
		const screen = await render(Page, { data: pageData() } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Audit log" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("combobox", { name: "Actor" }))
			.toBeVisible();
		const table = screen.getByRole("table", {
			name: "Audit entries, newest first",
		});
		const rows = table.getByRole("row").elements();
		expect(rows).toHaveLength(3);
		expect(rows[1]!.textContent).toContain("core:meeting-type.access-changed");
		expect(rows[1]!.textContent).toContain("meeting-type: type-1");
		expect(rows[2]!.textContent).toContain("System");
		await expect
			.element(screen.getByRole("link", { name: "Details of entry 12" }))
			.toHaveAttribute("href", `/admin/audit?entry=${idOf(12)}`);
		await expect
			.element(screen.getByRole("link", { name: "Older entries" }))
			.toHaveAttribute("href", "/admin/audit?before=40");
		await expect
			.element(screen.getByRole("link", { name: "Download as CSV" }))
			.toHaveAttribute("href", "/admin/audit/export");
		await expect
			.element(screen.getByText("The chain is intact", { exact: false }))
			.not.toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows no older link on the last page", async () => {
		const screen = await render(Page, {
			data: pageData({ links: { ...links, older: undefined } }),
		} as never);
		await expect
			.element(
				screen.getByRole("table", { name: "Audit entries, newest first" }),
			)
			.toBeVisible();
		expect(
			screen.container.querySelector('a[href="/admin/audit?before=40"]'),
		).toBeNull();
	});

	it("says so when no entry matches", async () => {
		const screen = await render(Page, {
			data: pageData({ entries: [], links: { ...links, older: undefined } }),
		} as never);
		await expect
			.element(screen.getByText("No entries match these filters."))
			.toBeVisible();
		expect(screen.container.querySelector("table")).toBeNull();
	});

	it("opens the entry's details in a drawer, with the metadata and the chain", async () => {
		const screen = await render(Page, {
			data: pageData({ selected: selectedEntry() }),
		} as never);
		const drawer = screen.getByRole("dialog", { name: "Entry 12" });
		await expect.element(drawer).toBeVisible();
		const text = drawer.element().textContent ?? "";
		expect(text).toContain("User");
		expect(text).toContain("u-1");
		expect(text).toContain("meeting-type: type-1");
		expect(text).toContain("192.0.2.7");
		expect(text).toContain("Firefox");
		expect(text).toContain("r-1");
		expect(text).toContain('"public"');
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows the missing values of an entry without an actor, target, address or browser", async () => {
		const screen = await render(Page, {
			data: pageData({
				selected: selectedEntry({
					actorKind: "system",
					actorId: null,
					targetKind: null,
					targetId: null,
					ip: null,
					userAgent: null,
					requestId: null,
				}),
			}),
		} as never);
		const text =
			screen.getByRole("dialog", { name: "Entry 12" }).element().textContent ??
			"";
		expect(text).toContain("System");
		expect(text).toContain("None");
	});

	it("returns to the list when the drawer closes", async () => {
		const screen = await render(Page, {
			data: pageData({ selected: selectedEntry() }),
		} as never);
		await expect
			.element(screen.getByRole("dialog", { name: "Entry 12" }))
			.toBeVisible();
		await userEvent.keyboard("{Escape}");
		expect(remote.navigated).toEqual(["/admin/audit?before=40"]);
	});
});

describe("verifying the audit chain", () => {
	it("reports an intact chain", async () => {
		remote.result = { ok: true, checked: 3 };
		const screen = await render(Page, { data: pageData() } as never);
		await expect
			.element(screen.getByText("The chain is intact: 3 entries checked."))
			.toBeVisible();
	});

	it("reports where a broken chain breaks and why", async () => {
		remote.result = {
			ok: false,
			checked: 8,
			failure: { seq: 9, id: "x", reason: "link" },
		};
		const screen = await render(Page, { data: pageData() } as never);
		await expect
			.element(
				screen.getByText(
					"The chain is broken at entry 9: an earlier entry was changed or removed.",
				),
			)
			.toBeVisible();
	});

	it("names each reason of a broken chain", async () => {
		for (const [reason, text] of [
			["hash", "the entry was changed"],
			["anchor", "entries before it were removed"],
		] as const) {
			remote.result = {
				ok: false,
				checked: 0,
				failure: { seq: 1, id: "x", reason },
			};
			const screen = await render(Page, { data: pageData() } as never);
			await expect
				.element(screen.getByText(text, { exact: false }))
				.toBeVisible();
			screen.unmount();
		}
	});
});
