import * as Y from "@y/y";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { CORE_REGISTRY } from "#lib/editor/bridge/schema.ts";
import { createQuickFixes } from "#lib/editor/diagnostics/quickfixes.ts";
import { Temporal } from "#lib/time/temporal.ts";
import PublishDialog from "./PublishDialog.svelte";

const remote = vi.hoisted(() => ({
	pending: 0,
	/** The enhance callback the form registers, which SvelteKit calls on submit. */
	callback: undefined as ((form: unknown) => Promise<void>) | undefined,
}));
vi.mock("#lib/remote/protocols.remote.ts", () => ({
	publish: {
		get pending() {
			return remote.pending;
		},
		fields: {
			allIssues: () => [],
			protocolId: { as: (type: string, value: string) => ({ type, value }) },
			version: { as: (type: string, value: string) => ({ type, value }) },
		},
		enhance: (callback: (form: unknown) => Promise<void>) => {
			remote.callback = callback;
			return { method: "POST" };
		},
		preflight(this: unknown) {
			return this;
		},
	},
}));

useLocale("en");

const FRONT = "---\ndate: 2027-03-01\n---\n\n";
const ERROR_TEXT = `${FRONT}## A {title="${"y".repeat(250)}"}\n`;

function props(text: string, extra: Record<string, unknown> = {}) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	return {
		ytext,
		open: true,
		title: "Board 2027-03-01",
		protocolId: "5c7e4d2a-0000-4000-8000-000000000042",
		version: 4,
		registry: CORE_REGISTRY,
		lint: {
			registry: CORE_REGISTRY,
			context: {
				locale: "en",
				timeZone: "UTC",
				directory: [],
				attendees: [],
				earlierOccurrences: [],
				attachments: [],
			},
		},
		canEdit: true,
		indexing: "index" as const,
		hasInternal: false,
		...extra,
	};
}

describe("the publish dialog", () => {
	it("says nothing blocks a clean text and offers to publish, with the indexing and the public version", async () => {
		const screen = await render(PublishDialog, props(`${FRONT}## A\n`));
		await expect
			.element(screen.getByText("Nothing blocks publishing."))
			.toBeVisible();
		await expect
			.element(screen.getByText("Search engines may index the public page."))
			.toBeVisible();
		await expect
			.element(screen.getByText(/Check it with “View as public”/))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeEnabled();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("lists a critical blocker, disables publishing and says that no search engine is asked", async () => {
		const screen = await render(
			PublishDialog,
			props("## No date\n", { indexing: "noindex", hasInternal: true }),
		);
		await expect
			.element(screen.getByText("Problems that block publishing"))
			.toBeVisible();
		await expect.element(screen.getByText(/cannot be ignored/)).toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeDisabled();
		await expect
			.element(
				screen.getByText(
					"Search engines are asked not to index the public page.",
				),
			)
			.toBeVisible();
		await expect
			.element(screen.getByText(/second PDF with the internal version/))
			.toBeVisible();
	});

	it("moves an ignored error to the collapsed list and then allows publishing", async () => {
		const screen = await render(PublishDialog, props(ERROR_TEXT));
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeDisabled();
		await screen
			.getByRole("textbox", { name: /Reason for ignoring/ })
			.fill("legacy title");
		await screen
			.getByRole("button", { name: /^Ignore and allow publishing/ })
			.click();
		await expect.element(screen.getByText("Ignored errors (1)")).toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeEnabled();
		// The ignore can be removed again from the collapsed list.
		await screen.getByText("Ignored errors (1)").click();
		await screen.getByRole("button", { name: /^Remove ignore/ }).click();
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeDisabled();
	});

	it("offers the quick fix of a blocker, applies it and says what it did", async () => {
		const text = "---\ndate: +1w\n---\n\n## A\n";
		const base = props(text);
		// With the meeting type the front matter is checked against its schema.
		const options = {
			...base,
			lint: { ...base.lint, meetingType: { short: "T", fields: [] } },
		};
		const quickFixes = createQuickFixes({
			registry: CORE_REGISTRY,
			lint: options.lint,
			rules: {
				protocol: {
					id: "p",
					date: Temporal.PlainDate.from("2027-03-01"),
					status: "in-progress",
				},
				type: { id: "t", shortName: "T" },
				settings: {},
			},
			now: () => Temporal.Instant.from("2026-12-09T10:00:00Z"),
		});
		const screen = await render(PublishDialog, { ...options, quickFixes });
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeDisabled();
		await screen
			.getByRole("button", { name: /^Replace with 2026-12-16/ })
			.click();
		expect(options.ytext.toString()).toBe(
			"---\ndate: 2026-12-16\n---\n\n## A\n",
		);
		await expect
			.element(screen.getByText("Nothing blocks publishing."))
			.toBeVisible();
		await expect
			.element(screen.getByText(/Fixed: Replace with 2026-12-16/))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Publish protocol" }))
			.toBeEnabled();
	});

	it("shows no quick fix without the provider, which only a user who may edit gets", async () => {
		const screen = await render(PublishDialog, props(ERROR_TEXT));
		await expect
			.element(screen.getByText("Problems that block publishing"))
			.toBeVisible();
		expect(
			screen.getByRole("list", { name: "Quick fixes" }).elements(),
		).toEqual([]);
	});

	it("closes when a diagnostic's text is asked for", async () => {
		const screen = await render(PublishDialog, props("## No date\n"));
		await screen.getByRole("button", { name: /Go to text/ }).click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("links to the protocol's search engine choice when the user may change it, and not otherwise", async () => {
		const withLink = await render(
			PublishDialog,
			props(`${FRONT}## A\n`, { canChangeIndexing: true }),
		);
		const link = withLink.getByRole("link", {
			name: "Go to the “Search engines” choice on this page",
		});
		await expect.element(link).toHaveAttribute("href", "#search-engines");
		await link.click();
		await expect.element(withLink.getByRole("dialog")).not.toBeInTheDocument();
		const withoutLink = await render(PublishDialog, props(`${FRONT}## A\n`));
		expect(
			withoutLink.getByRole("link", { name: /Search engines/ }).query(),
		).toBeNull();
	});

	it("hands the diagnostic's offset to the editors, then closes", async () => {
		const onGoTo = vi.fn();
		const screen = await render(
			PublishDialog,
			props("## No date\n", { onGoTo }),
		);
		await screen.getByRole("button", { name: /Go to text/ }).click();
		expect(onGoTo).toHaveBeenCalledTimes(1);
		const [offset] = onGoTo.mock.calls[0] as [number];
		expect(offset).toBe(0);
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("closes with the Close button", async () => {
		const screen = await render(PublishDialog, props(`${FRONT}## A\n`));
		await screen.getByRole("button", { name: "Close" }).last().click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("shows that it is publishing while the form is pending", async () => {
		remote.pending = 1;
		const p = props(`${FRONT}## A\n`);
		const screen = await render(PublishDialog, p);
		await expect
			.element(screen.getByRole("button", { name: "Publishing …" }))
			.toBeDisabled();
		remote.pending = 0;
	});

	it("keeps the ignore actions away from someone who may not edit", async () => {
		const screen = await render(
			PublishDialog,
			props(ERROR_TEXT, { canEdit: false }),
		);
		expect(screen.getByRole("button", { name: /^Ignore/ }).elements()).toEqual(
			[],
		);
	});

	it("closes from the ignored list's own go-to action as well", async () => {
		const screen = await render(PublishDialog, props(ERROR_TEXT));
		await screen
			.getByRole("textbox", { name: /Reason for ignoring/ })
			.fill("legacy title");
		await screen
			.getByRole("button", { name: /^Ignore and allow publishing/ })
			.click();
		await screen.getByText("Ignored errors (1)").click();
		await screen.getByRole("button", { name: /Go to text/ }).click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("shows why the publish was refused and keeps the dialog open", async () => {
		const screen = await render(PublishDialog, props(`${FRONT}## A\n`));
		const refused = Object.assign(new Error("refused"), {
			status: 409,
			body: { code: "hook-aborted", message: "The calendar is full." },
		});
		// SvelteKit calls the form's callback on submit; the publish is refused.
		await remote.callback?.({ submit: () => Promise.reject(refused) });
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The calendar is full.");
		await expect.element(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("shows no refusal once the publish succeeds", async () => {
		const screen = await render(PublishDialog, props(`${FRONT}## A\n`));
		await remote.callback?.({ submit: () => Promise.resolve(true) });
		expect(screen.getByRole("alert").elements()).toEqual([]);
	});
});
