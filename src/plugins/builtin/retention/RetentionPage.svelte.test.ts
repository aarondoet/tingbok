import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SvelteMap } from "svelte/reactivity";
import type { Locator } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import WithConfirmations from "../../../../tests/helpers/WithConfirmations.svelte";
import RetentionPage from "./RetentionPage.svelte";
import type { Overview } from "./view.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const PROTOCOLS: Overview["datasets"][number] = {
	key: "core/protocols",
	label: "Protocols",
	effect: "delete",
	byType: true,
	byStatus: true,
	policies: [
		{ typeId: "", status: "draft", days: 90 },
		{ typeId: "board", status: "draft", days: null },
		{ typeId: "gone", status: "draft", days: 10 },
	],
	marked: 2,
};
const PEOPLE: Overview["datasets"][number] = {
	key: "builtin:people/people",
	label: "People",
	effect: "forget",
	byType: false,
	byStatus: false,
	policies: [],
	marked: 0,
};
const GROUPS: Overview["datasets"][number] = {
	key: "builtin:people/groups",
	label: "Groups",
	exempt: "configuration",
	byType: false,
	byStatus: false,
	policies: [],
	marked: 0,
};
const HOLD = {
	protocolId: "p-1",
	title: "board-2026-01-05",
	reason: "Dispute",
	by: "Ada",
	at: "2026-02-01T10:00:00Z",
};
const RUN: Overview["runs"][number] = {
	id: "r-1",
	state: "done",
	manual: false,
	startedAt: "2026-03-01T02:00:00Z",
	finishedAt: "2026-03-01T02:01:00Z",
	counts: {
		"core/protocols": { marked: 1, purged: 2, released: 3, failed: 4 },
	},
};
const MARK = {
	dataset: "core/protocols",
	recordId: "p-2",
	title: "board-2025-01-05",
	at: "2026-03-01T02:00:00Z",
	purgeAt: "2026-03-31T02:00:00Z",
};
const OVERVIEW: Overview = {
	graceDays: 30,
	datasets: [PROTOCOLS, PEOPLE, GROUPS],
	types: [
		{ id: "board", name: "Board" },
		{ id: "staff", name: "Staff" },
	],
	holds: [HOLD],
	runs: [RUN],
};

/** A fake server: each action has an answer, or a function of its input; an `Error` rejects. */
type Answers = Record<string, unknown>;
const defaults: Answers = {
	overview: OVERVIEW,
	marks: { marks: [MARK], more: false },
	preview: { due: 3, samples: ["board-2025-01-05"] },
	savePolicies: {},
	setExempt: {},
	setHold: {},
	liftHold: {},
	runNow: {},
	findProtocols: [{ id: "p-9", slug: "board-2026-05-05" }],
};

async function open(answers: Answers = {}) {
	const current: Answers = { ...defaults, ...answers };
	const calls: { action: string; input: unknown }[] = [];
	// The app's remote calls count what is pending in reactive state, which an effect that calls one must not follow.
	const pending = new SvelteMap([["calls", 0]]);
	const call = async (_plugin: string, action: string, input: unknown) => {
		pending.set("calls", pending.get("calls")! + 1);
		calls.push({ action, input });
		const answer = current[action];
		const value =
			typeof answer === "function"
				? await (answer as (input: unknown) => unknown)(input)
				: answer;
		if (value instanceof Error) throw value;
		return value;
	};
	const screen = await render(Provide, {
		props: {
			runtime: new ClientRuntime([], call as never),
			scope: "builtin:retention",
			target: WithConfirmations,
			props: { component: RetentionPage },
		},
	});
	const named = (action: string) =>
		calls.filter((entry) => entry.action === action).map(({ input }) => input);
	return { screen, named, answers: current };
}
type Screen = Awaited<ReturnType<typeof open>>["screen"];

const GENERIC = "That did not work. Try again.";
const alert = (screen: Screen, text: string) =>
	expect.element(screen.getByRole("alert").getByText(text)).toBeVisible();
/** Waits until the element's text matches: the browser layer's own matcher compares whole strings only. */
const shows = (locator: Locator, text: RegExp) =>
	expect.poll(() => locator.element().textContent).toMatch(text);
const editor = (screen: Screen, name: string) =>
	screen.getByRole("region", { name, exact: true });

describe("RetentionPage", () => {
	it("shows the rules, the data without rules, the marks, the holds and the runs, without violations", async () => {
		const { screen } = await open();
		await forEachPointer(async () => {
			await expect
				.element(screen.getByRole("heading", { level: 1, name: "Retention" }))
				.toBeVisible();
			const groups = screen
				.getByRole("table", { name: "Data without rules" })
				.getByRole("row", { name: /Groups/ });
			await shows(groups, /does not age/);
			await expect
				.element(screen.getByRole("button", { name: `Exempt ${MARK.title}` }))
				.toBeVisible();
			await shows(
				screen.getByRole("table", { name: "Legal holds" }),
				/Dispute.*Ada/,
			);
			await shows(
				screen.getByRole("table", { name: "Runs" }),
				/Finished.*Protocols: 1 marked, 2 purged, 3 no longer due, 4 failed/,
			);
			await expectNoAxeViolations(screen.container);
		});
	});

	it("says why there is nothing to see", async () => {
		const { screen } = await open({
			overview: Object.assign(new Error("no"), { status: 403 }),
		});
		await alert(
			screen,
			"You need the permission to manage retention to use this page.",
		);
		const failed = await open({ overview: new Error("down") });
		await alert(failed.screen, "The data could not be loaded.");
	});

	it("shows empty lists, a run that did nothing and one with errors, and a plugin that is off by its key", async () => {
		const zero = { marked: 0, purged: 0, released: 0, failed: 0 };
		const { screen } = await open({
			overview: {
				...OVERVIEW,
				holds: [{ ...HOLD, by: undefined }],
				runs: [
					{ ...RUN, id: "a", state: "running", manual: true, counts: {} },
					{
						...RUN,
						id: "b",
						state: "failed",
						counts: { "acme:x/notes": { ...zero, error: true } },
					},
				],
			},
			marks: { marks: [], more: false },
		});
		const runs = screen.getByRole("table", { name: "Runs" });
		await shows(runs, /Started by hand\s*Not finished\s*Nothing changed\./);
		await shows(runs, /Finished with errors\s*acme:x\/notes could not/);
		await expect.element(screen.getByText("There are none.")).toBeVisible();
		const holds = screen.getByRole("table", { name: "Legal holds" });
		await shows(holds, /Dispute/);
		expect(holds.element().textContent).not.toContain("Ada");

		const none = await open({ overview: { ...OVERVIEW, holds: [], runs: [] } });
		await expect
			.element(
				none.screen.getByText("No protocol is under a legal hold.").last(),
			)
			.toBeVisible();
		await expect
			.element(none.screen.getByText("There has been no run yet.").last())
			.toBeVisible();
	});
});

describe("the rules", () => {
	it("are saved after a question that names what is due", async () => {
		const { screen, named } = await open();
		const protocols = editor(screen, "Protocols");
		const first = protocols.getByRole("group", { name: "Rule 1" });
		await first.getByRole("spinbutton", { name: /^Age in days/ }).fill("120");
		await first
			.getByRole("combobox", { name: "Status" })
			.selectOptions("Published");
		// A type that was deleted keeps its rule until someone removes it.
		await shows(
			protocols.getByRole("group", { name: "Rule 3" }),
			/Deleted type \(gone\)/,
		);
		await protocols.getByRole("button", { name: "Remove rule 3" }).click();
		await protocols.getByRole("button", { name: "Save rules" }).click();

		const dialog = screen.getByRole("dialog");
		await shows(dialog, /“Protocols”/);
		await shows(dialog, /board-2025-01-05/);
		await expectNoAxeViolations(document.body);
		await dialog.getByRole("button", { name: "Turn on rules" }).click();
		const input = {
			dataset: "core/protocols",
			policies: [
				{ typeId: "", status: "published", days: 120 },
				{ typeId: "board", status: "draft", days: null },
			],
		};
		await expect.poll(() => named("savePolicies")).toEqual([input]);
		expect(named("preview")).toEqual([input]);
		await expect.poll(() => named("overview")).toHaveLength(2);
		await expect.poll(() => named("marks")).toHaveLength(2);
	});

	it("are not saved when the question is answered with no", async () => {
		const { screen, named } = await open({ preview: { due: 0, samples: [] } });
		const people = editor(screen, "People");
		await expect
			.element(people.getByText("No rule: everything is kept."))
			.toBeVisible();
		await people.getByRole("button", { name: "Add a rule" }).click();
		// There is room for one rule only.
		await expect
			.element(people.getByRole("button", { name: "Add a rule" }))
			.not.toBeInTheDocument();
		await people.getByRole("button", { name: "Save rules" }).click();
		const dialog = screen.getByRole("dialog");
		await shows(dialog, /No record is due today\./);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(people.getByRole("button", { name: "Save rules" }))
			.toBeEnabled();
		expect(named("savePolicies")).toEqual([]);
	});

	it("need no question when nothing is purged", async () => {
		const { screen, named } = await open({
			overview: {
				...OVERVIEW,
				datasets: [{ ...PROTOCOLS, policies: [PROTOCOLS.policies[0]!] }],
			},
		});
		const protocols = editor(screen, "Protocols");
		await protocols.getByRole("button", { name: "Add a rule" }).click();
		const second = protocols.getByRole("group", { name: "Rule 2" });
		await second
			.getByRole("combobox", { name: "Meeting type" })
			.selectOptions("Staff");
		await second
			.getByRole("combobox", { name: "What happens" })
			.selectOptions("Keep");
		await expect
			.element(second.getByRole("spinbutton"))
			.not.toBeInTheDocument();
		await protocols.getByRole("button", { name: "Remove rule 1" }).click();
		await protocols.getByRole("button", { name: "Save rules" }).click();
		await expect
			.poll(() => named("savePolicies"))
			.toEqual([
				{
					dataset: "core/protocols",
					policies: [{ typeId: "staff", status: "planned", days: null }],
				},
			]);
		expect(named("preview")).toEqual([]);
	});

	it("say why they were refused, and when a call fails", async () => {
		const { screen, answers } = await open({
			preview: { refused: "invalid-policies", due: 0, samples: [] },
		});
		const save = editor(screen, "Protocols").getByRole("button", {
			name: "Save rules",
		});
		await save.click();
		await alert(
			screen,
			"Give each meeting type and status one rule only, with an age of at least one day.",
		);
		answers.preview = defaults.preview;
		answers.savePolicies = { refused: "unknown-dataset" };
		await save.click();
		const confirm = screen.getByRole("button", { name: "Turn on rules" });
		await confirm.click();
		await alert(
			screen,
			"This kind of data is not available any more. Reload the page.",
		);
		answers.savePolicies = new Error("down");
		await save.click();
		await confirm.click();
		await alert(screen, GENERIC);
	});
});

describe("the marks", () => {
	it("are paged, exempted and marked again", async () => {
		const second = { ...MARK, recordId: "p-3", title: "board-2025-02-05" };
		const { screen, named } = await open({
			marks: (input: { state: string; after?: unknown }) =>
				input.after
					? { marks: [second], more: false }
					: { marks: [MARK], more: input.state === "marked" },
		});
		await screen.getByRole("button", { name: "Show more" }).click();
		await expect
			.element(screen.getByRole("button", { name: `Exempt ${second.title}` }))
			.toBeVisible();
		expect(named("marks").at(-1)).toEqual({
			state: "marked",
			after: { dataset: "core/protocols", recordId: "p-2" },
		});
		await screen.getByRole("button", { name: `Exempt ${MARK.title}` }).click();
		await expect
			.poll(() => named("setExempt"))
			.toEqual([{ dataset: "core/protocols", recordId: "p-2", exempt: true }]);

		await screen
			.getByRole("combobox", { name: "Show" })
			.selectOptions("Exempt");
		await screen
			.getByRole("button", { name: `Lift the exemption of ${MARK.title}` })
			.click();
		await expect
			.poll(() => named("setExempt").at(-1))
			.toEqual({ dataset: "core/protocols", recordId: "p-2", exempt: false });
	});

	it("show a record without a day of its purge while the list changes", async () => {
		const { screen } = await open({
			marks: { marks: [{ ...MARK, purgeAt: undefined }], more: false },
		});
		await expect
			.element(screen.getByRole("button", { name: `Exempt ${MARK.title}` }))
			.toBeVisible();
	});

	it("say why a plugin keeps one, in the list and in the runs", async () => {
		const { screen } = await open({
			marks: { marks: [{ ...MARK, keptBecause: "Tax audit" }], more: false },
			overview: {
				...OVERVIEW,
				runs: [
					{
						...RUN,
						counts: {
							"core/protocols": {
								marked: 0,
								purged: 0,
								released: 0,
								failed: 0,
								kept: 1,
							},
						},
					},
				],
			},
		});
		await expect
			.element(screen.getByText("Kept by a plugin: Tax audit"))
			.toBeVisible();
		await shows(
			screen.getByRole("table", { name: "Runs" }),
			/Protocols: a plugin kept/,
		); // The sample messages show the text of a plural as it is written.
		await expectNoAxeViolations(screen.container);
	});

	it("say why a change was refused, and when a call fails", async () => {
		const { screen, answers } = await open({
			setExempt: { refused: "not-found" },
		});
		const exempt = screen.getByRole("button", { name: `Exempt ${MARK.title}` });
		await exempt.click();
		await alert(
			screen,
			"This entry has changed. The list has been loaded again.",
		);
		answers.setExempt = new Error("down");
		await exempt.click();
		await alert(screen, GENERIC);
		answers.setExempt = {};
		answers.marks = new Error("down");
		await exempt.click();
		await alert(screen, GENERIC);
	});

	it("ignore an answer that a newer one has overtaken", async () => {
		let release: (page: unknown) => void = () => {};
		const { screen } = await open({
			marks: ({ state }: { state: string }) =>
				state === "marked"
					? new Promise((resolve) => (release = resolve))
					: { marks: [{ ...MARK, title: "kept" }], more: false },
		});
		await screen
			.getByRole("combobox", { name: "Show" })
			.selectOptions("Exempt");
		const kept = screen.getByRole("button", {
			name: "Lift the exemption of kept",
		});
		await expect.element(kept).toBeVisible();
		release({ marks: [MARK], more: false });
		await new Promise((resolve) => setTimeout(resolve, 50));
		await expect.element(kept).toBeVisible();
	});
});

describe("the legal holds", () => {
	const pick = async (screen: Screen, date = "05/05/2026") => {
		await screen
			.getByRole("combobox", { name: "Meeting type (required)" })
			.last()
			.selectOptions("Board");
		await screen
			.getByRole("textbox", { name: /Date of the meeting/ })
			.fill(date);
		// Leaving the field reads the date.
		await screen.getByRole("textbox", { name: /Reason/ }).click();
	};

	it("are set on a protocol found by type and day", async () => {
		const { screen, named } = await open();
		await pick(screen);
		await screen
			.getByRole("textbox", { name: /Reason/ })
			.fill("Dispute about it");
		// The only protocol of the day is chosen already.
		await screen.getByRole("button", { name: "Set hold" }).click();
		await expect
			.poll(() => named("setHold"))
			.toEqual([{ protocolId: "p-9", reason: "Dispute about it" }]);
		expect(named("findProtocols")).toEqual([
			{ typeId: "board", date: "2026-05-05" },
		]);
		await expect.poll(() => named("overview")).toHaveLength(2);
	});

	it("ask which protocol when a day has several, and say when it has none", async () => {
		const { screen, answers } = await open({
			findProtocols: [
				{ id: "p-8", slug: "board-a" },
				{ id: "p-9", slug: "board-b" },
			],
		});
		await pick(screen);
		const set = screen.getByRole("button", { name: "Set hold" });
		await expect.element(set).toBeDisabled();
		await screen
			.getByRole("combobox", { name: /^Protocol/ })
			.selectOptions("board-b");
		await expect.element(set).toBeEnabled();
		answers.findProtocols = [];
		await pick(screen, "05/06/2026");
		await expect
			.element(
				screen.getByText("There is no protocol of this type on this day."),
			)
			.toBeVisible();
		answers.findProtocols = new Error("down");
		await pick(screen, "05/07/2026");
		await alert(screen, GENERIC);
	});

	it("ignore an answer for a day that is no longer chosen", async () => {
		const pending: Record<string, (value: unknown) => void> = {};
		const { screen } = await open({
			findProtocols: ({ date }: { date: string }) =>
				new Promise((resolve) => (pending[date] = resolve)),
		});
		await pick(screen, "05/05/2026");
		await expect.poll(() => Object.keys(pending)).toContain("2026-05-05");
		await pick(screen, "05/06/2026");
		await expect.poll(() => Object.keys(pending)).toContain("2026-05-06");
		await pick(screen, "05/07/2026");
		await expect.poll(() => Object.keys(pending)).toContain("2026-05-07");
		pending["2026-05-07"]!([]);
		const none = screen.getByText(
			"There is no protocol of this type on this day.",
		);
		await expect.element(none).toBeVisible();
		pending["2026-05-05"]!([{ id: "p-1", slug: "late" }]);
		pending["2026-05-06"]!(new Error("late"));
		await new Promise((resolve) => setTimeout(resolve, 50));
		await expect.element(none).toBeVisible();
		await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
	});

	it("are lifted after a question", async () => {
		const { screen, named, answers } = await open();
		const lift = screen.getByRole("button", {
			name: `Lift the hold on ${HOLD.title}`,
		});
		await lift.click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		expect(named("liftHold")).toEqual([]);
		await lift.click();
		const confirm = screen.getByRole("button", {
			name: "Lift hold",
			exact: true,
		});
		await confirm.click();
		await expect.poll(() => named("liftHold")).toEqual([{ protocolId: "p-1" }]);
		answers.liftHold = { refused: "not-found" };
		await lift.click();
		await confirm.click();
		await alert(
			screen,
			"This entry has changed. The list has been loaded again.",
		);
		answers.liftHold = new Error("down");
		await lift.click();
		await confirm.click();
		await alert(screen, GENERIC);
	});

	it("name the plugin whose hold it is, and lift that one only", async () => {
		const { screen, named } = await open({
			overview: {
				...OVERVIEW,
				holds: [HOLD, { ...HOLD, pluginId: "example:archive", reason: "Tax" }],
			},
		});
		const holds = screen.getByRole("table", { name: "Legal holds" });
		await shows(holds, /example:archive, .*2026/);
		await screen
			.getByRole("button", {
				name: `Lift the hold of example:archive on ${HOLD.title}`,
			})
			.click();
		await screen
			.getByRole("button", { name: "Lift hold", exact: true })
			.click();
		await expect
			.poll(() => named("liftHold"))
			.toEqual([{ protocolId: "p-1", pluginId: "example:archive" }]);
	});

	it("say why setting one was refused", async () => {
		const { screen } = await open({ setHold: { refused: "already-held" } });
		await pick(screen);
		await screen.getByRole("textbox", { name: /Reason/ }).fill("Again");
		await screen.getByRole("button", { name: "Set hold" }).click();
		await alert(screen, "This protocol is already under a legal hold.");
		await expect
			.element(screen.getByRole("textbox", { name: /Reason/ }))
			.toHaveValue("Again");
	});
});

describe("a run by hand", () => {
	it("starts after a question", async () => {
		const { screen, named, answers } = await open();
		const run = screen.getByRole("button", { name: "Run now" });
		await run.click();
		const dialog = screen.getByRole("dialog");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		expect(named("runNow")).toEqual([]);
		await run.click();
		await dialog.getByRole("button", { name: "Run now" }).click();
		await expect
			.element(
				screen.getByText("The run starts in a moment.", { exact: false }),
			)
			.toBeVisible();
		answers.runNow = new Error("down");
		await run.click();
		await dialog.getByRole("button", { name: "Run now" }).click();
		await alert(screen, GENERIC);
	});
});
