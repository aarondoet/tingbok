import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import { VoteBox } from "../../tests/helpers/ballots-client.ts";
import PickerStub from "../../tests/helpers/PickerStub.svelte";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import {
	ANSWER_PROBLEMS,
	CREATE_PROBLEMS,
	DECIDE_PROBLEMS,
	type PollView,
} from "./actions.ts";
import AnswerPage from "./AnswerPage.svelte";
import client from "./client.ts";
import {
	answerProblem,
	createProblem,
	decideProblem,
	failureText,
	optionText,
} from "./labels.ts";
import ListPage from "./ListPage.svelte";
import NewPage from "./NewPage.svelte";
import PollPage from "./PollPage.svelte";
import { OPTIONS_MAX } from "./types.ts";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:polls" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => setContextProvider(() => undefined));

type Answers = Record<string, (input: never) => unknown>;
const forgetPapers = vi.fn();
/** Chooses the only calendar at once, as the real one does with the default. */
const pickerLabels: string[] = [];
const CalendarPicker = (
	_anchor: unknown,
	props: { value: string; label: string },
) => {
	pickerLabels.push(props.label);
	queueMicrotask(() => {
		if (props.value === "") props.value = "c1";
	});
};
const EXPORTS: Record<string, object> = {
	"tingbok:ballots": { VoteBox, forgetPapers },
	"builtin:people": { PersonPicker: PickerStub },
	"builtin:calendar": { CalendarPicker },
};

/** Renders a component of the plugin. An action without an answer fails, as without a connection. */
async function show(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	component: Component<any>,
	props: Record<string, unknown>,
	answers: Answers = {},
	plugins = EXPORTS,
) {
	const asked = vi.fn(async (action: string, input: unknown) => {
		if (!(action in answers)) throw new Error("offline");
		return await answers[action]!(input as never);
	});
	const runtime = {
		slots: () => [],
		access: () => ({ get: (id: string) => plugins[id] }),
		callAction: (_plugin: string, action: string, input: unknown) =>
			asked(action, input),
	};
	const screen = await render(Provide, {
		props: {
			runtime: runtime as never,
			scope: ID,
			target: WithConfirmations,
			props: { component, ...props },
		},
	});
	const inputs = (action: string) =>
		asked.mock.calls
			.filter(([name]) => name === action)
			.map(([, input]) => input);
	return { screen, answers, inputs };
}
type Screen = Awaited<ReturnType<typeof show>>["screen"];

const button = (screen: Screen, name: string) =>
	screen.getByRole("button", { name, exact: true });
const radio = (screen: Screen, group: RegExp, name: string) =>
	screen
		.getByRole("group", { name: group })
		.getByRole("radio", { name, exact: true });
/** A required field has more in its label than its name. */
const field = (screen: Screen, name: string) =>
	screen.getByLabelText(name, { exact: false });
const dateField = (screen: Screen) =>
	screen.getByRole("combobox", { name: "Date", exact: true });
const sees = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text).first()).toBeVisible();
const lacks = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text)).not.toBeInTheDocument();
/** The browser layer's own matcher compares whole strings. */
const alerts = (screen: Screen, text: RegExp) =>
	expect
		.poll(() => screen.container.querySelector("[role=alert]")?.textContent)
		.toMatch(text);
/** Answers the question of a dialog. */
const reply = (screen: Screen, name: string) =>
	screen.getByRole("dialog").getByRole("button", { name, exact: true }).click();
/** Follows no link: a test page has no router. */
function linksFollowed() {
	const followed: string[] = [];
	const stop = (event: MouseEvent) => {
		const link = (event.target as Element).closest("a");
		if (link === null) return;
		event.preventDefault();
		followed.push(link.getAttribute("href")!);
	};
	document.addEventListener("click", stop);
	return {
		followed,
		[Symbol.dispose]: () => document.removeEventListener("click", stop),
	};
}

const DATES: PollView = {
	id: "x1",
	kind: "dates",
	title: "Summer party",
	body: "Where and when?",
	state: "open",
	organiser: "Eva Editor",
	timeZone: "Europe/Berlin",
	options: [
		{ id: "o1", start: "2027-04-05T18:00", end: "2027-04-05T20:00" },
		{ id: "o2", start: "2027-04-09T18:00" },
	],
	multiple: false,
	anonymous: false,
	open: true,
	mine: false,
	joining: false,
	mayAnswer: true,
};
const QUESTION: PollView = {
	...DATES,
	kind: "question",
	title: "Drinks",
	body: "",
	options: [
		{ id: "o1", label: "Tea" },
		{ id: "o2", label: "Coffee" },
	],
};
const person = (
	name: string,
	answers?: PollView["own"],
	more: object = {},
) => ({
	id: name,
	name,
	viaLink: false,
	unreachable: false,
	...(answers === undefined ? {} : { answers }),
	...more,
});
const page = (
	poll: PollView | undefined,
	answers: Answers = {},
	plugins = EXPORTS,
) =>
	show(
		PollPage,
		{
			data: {
				params: { id: "x1" },
				output: poll === undefined ? {} : { poll },
			},
		},
		answers,
		plugins,
	);

it("adds its pages and its place in the navigation", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({
		ui: { route: add, navItem: add },
		availability: (name: string) => name,
	} as never);
	expect(await loaded(added)).toEqual([
		["/", ListPage, { title: expect.any(Function) }],
		["/new", NewPage, { title: expect.any(Function) }],
		["/poll", PollPage, { title: expect.any(Function) }],
		["/answer", AnswerPage, { title: expect.any(Function), public: true }],
		[
			{
				label: expect.any(Function),
				href: "/x/tingbok/polls",
				order: 46,
				when: "used",
			},
		],
	]);
});

it("has a text for every code", () => {
	const texts = [
		...CREATE_PROBLEMS.map(createProblem),
		...DECIDE_PROBLEMS.map(decideProblem),
		...ANSWER_PROBLEMS.map((problem) => answerProblem(problem, "dates")),
		answerProblem("incomplete", "question"),
	];
	for (const text of texts) expect(text).toMatch(/^[A-Z].*\.$/);
	expect(new Set(texts).size).toBe(texts.length);
	// The server gives the reason when another plugin refused.
	const body = { code: "action-refused", message: "This calendar is gone." };
	expect(failureText({ body })).toBe("This calendar is gone.");
	expect(failureText({ body: { code: "action-refused" } })).toMatch(/^That/);
	expect(failureText(undefined)).toMatch(/^That did not work/);
	// A date that ends after midnight names both days.
	expect(
		optionText({
			id: "o1",
			start: "2027-04-05T20:00",
			end: "2027-04-06T01:00",
		}),
	).toMatch(/April 5, 2027.*April 6, 2027/);
});

describe("the list", () => {
	const list = (output: object) => show(ListPage, { data: { output } });

	it("shows the state of each poll and what is missing", async () => {
		await forEachPointer(async () => {
			const { screen } = await list({
				mayCreate: true,
				more: true,
				polls: [
					{
						id: "x1",
						title: "Summer party",
						kind: "dates",
						state: "open",
						deadline: "2027-03-28T18:00",
						mine: false,
						waiting: true,
					},
					{
						id: "x2",
						title: "Drinks",
						kind: "question",
						state: "decided",
						mine: true,
						waiting: false,
					},
				],
			});
			await expect
				.element(screen.getByRole("link", { name: "Summer party" }))
				.toHaveAttribute("href", "/x/tingbok/polls/poll?id=x1");
			await expect
				.element(screen.getByRole("link", { name: "New poll" }))
				.toHaveAttribute("href", "/x/tingbok/polls/new");
			await sees(screen, "Your answer is missing");
			await sees(screen, "Started by you");
			await sees(screen, "Date chosen");
			await sees(screen, /Mar 28, 2027/);
			await sees(screen, "The list shows 2 polls. Older ones are left out.");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("says when it is empty", async () => {
		const { screen } = await list({ mayCreate: false, more: false, polls: [] });
		await sees(screen, /^There is no poll/);
		await expect.element(screen.getByRole("link")).not.toBeInTheDocument();
		await screen.unmount();
		const one = await list({
			mayCreate: false,
			more: false,
			polls: [
				{
					id: "x1",
					title: "Drinks",
					kind: "question",
					state: "ended",
					mine: false,
					waiting: false,
				},
			],
		});
		await sees(one.screen, "Drinks");
		await lacks(one.screen, /^The list shows/);
	});
});

describe("a poll about dates", () => {
	it("takes an answer for each date and shows it afterwards", async () => {
		await forEachPointer(async () => {
			const { screen, answers, inputs } = await page(
				{
					...DATES,
					deadline: "2027-03-28T18:00",
					counts: { o1: { yes: 0, maybe: 0 }, o2: { yes: 0, maybe: 0 } },
					people: [],
				},
				{ answer: () => ({ problem: "incomplete" }) },
			);
			await sees(screen, "Where and when?");
			await sees(screen, "Started by Eva Editor.");
			await sees(screen, /^You can answer until Sunday, March 28, 2027/);
			await sees(screen, /Everybody who is asked sees your name/);
			await expectNoAxeViolations(screen.container);
			await radio(screen, /April 5/, "Yes").click();
			await button(screen, "Send answer").click();
			await alerts(screen, /^Answer for each date\.$/);
			expect(inputs("answer")).toEqual([{ id: "x1", answers: { o1: "yes" } }]);
			await radio(screen, /April 9/, "Maybe").click();
			const own = { o1: "yes", o2: "maybe" } as const;
			answers["answer"] = () => ({});
			answers["poll"] = () => ({
				poll: {
					...DATES,
					own,
					counts: { o1: { yes: 1, maybe: 0 }, o2: { yes: 0, maybe: 1 } },
					people: [person("Ada", own), person("Gus", own, { viaLink: true })],
				},
			});
			await button(screen, "Send answer").click();
			await sees(screen, /^Your answer is saved/);
			await expect.element(button(screen, "Change answer")).toBeVisible();
			await sees(screen, "Yes (2): Ada, Gus (through the shared link)");
			await sees(screen, "Suits most");
			expect(inputs("answer").at(-1)).toEqual({ id: "x1", answers: own });
			await screen.unmount();
		});
	});

	it("says who sees the answers when they are not open", async () => {
		const { screen } = await page({ ...DATES, open: false });
		await sees(screen, "Only Eva Editor sees who answered what.");
		await sees(screen, "Only Eva Editor sees the answers.");
		await button(screen, "Send answer").click();
		await alerts(screen, /^That did not work/);
	});

	it("shows what became of the date that was chosen", async () => {
		const decided = {
			...DATES,
			state: "decided",
			mayAnswer: false,
			chosen: "o1",
			counts: { o1: { yes: 1, maybe: 0 }, o2: { yes: 0, maybe: 0 } },
		} as const;
		const { screen } = await page({
			...decided,
			outcome: "meeting",
			protocol: "bd-1",
		});
		await sees(
			screen,
			/^The date is Monday, April 5, 2027.*6:00.*to 8:00.*\.$/,
		);
		await sees(screen, "A meeting is planned for it.");
		await expect
			.element(screen.getByRole("link", { name: "Open the planned protocol" }))
			.toHaveAttribute("href", "/protocols/bd-1");
		await sees(screen, "Chosen");
		await expectNoAxeViolations(screen.container);
		await screen.unmount();
		const event = await page({ ...decided, outcome: "event" });
		await sees(event.screen, /^It is in the calendar/);
		await event.screen.unmount();
		const note = await page({ ...decided, outcome: "note" });
		await lacks(note.screen, /calendar|A meeting/);
	});

	it("does not exist for whoever is not asked", async () => {
		const { screen } = await page(undefined);
		await sees(screen, /^This poll does not exist/);
		await screen.unmount();
		const bare = await show(PollPage, { data: { params: {} } });
		await sees(bare.screen, /^This poll does not exist/);
	});
});

describe("a question", () => {
	it("takes one answer, and shows the result at its end", async () => {
		const { screen, answers, inputs } = await page(QUESTION, {
			answer: () => ({}),
			poll: () => ({ poll: { ...QUESTION, own: { o2: "yes" } } }),
		});
		await sees(screen, /^Once the poll is over, everybody who is asked/);
		await sees(screen, "The result is shown here once the poll is over.");
		await button(screen, "Send answer").click();
		await expect
			.poll(() => inputs("answer"))
			.toEqual([{ id: "x1", answers: {} }]);
		await radio(screen, /Choose one answer/, "Coffee").click();
		answers["poll"] = () => ({
			poll: {
				...QUESTION,
				state: "ended",
				mayAnswer: false,
				counts: { o1: { yes: 0, maybe: 0 }, o2: { yes: 1, maybe: 0 } },
				people: [person("Ada", { o2: "yes" })],
			},
		});
		await button(screen, "Change answer").click();
		await expect
			.element(screen.getByRole("row", { name: /Coffee/ }))
			.toHaveTextContent("Coffee 1 Ada");
		expect(inputs("answer").at(-1)).toEqual({
			id: "x1",
			answers: { o2: "yes" },
		});
		await expectNoAxeViolations(screen.container);
	});

	it("takes several answers where it allows them", async () => {
		const { screen, inputs } = await page(
			{ ...QUESTION, multiple: true, own: { o1: "yes" } },
			{ answer: () => ({ problem: "over" }) },
		);
		const box = (name: string) => screen.getByRole("checkbox", { name });
		await expect.element(box("Tea")).toBeChecked();
		await box("Tea").click();
		await box("Coffee").click();
		await button(screen, "Change answer").click();
		await alerts(screen, /^The poll is over/);
		expect(inputs("answer")).toEqual([{ id: "x1", answers: { o2: "yes" } }]);
	});

	it("is answered in the box of the voting plugin when it is anonymous", async () => {
		const ballot = {
			ballotId: "b1",
			mode: "secret",
			options: QUESTION.options,
			personId: "p1",
			heads: 1,
			status: "open",
			publicKey: "",
		};
		const secret = { ...QUESTION, anonymous: true, open: false, ballot };
		const { screen, inputs } = await page(secret, {
			papers: () => ({ outcome: "closed" }),
			poll: () => ({ poll: { ...secret, ballot: undefined, state: "ended" } }),
		});
		await sees(screen, /^This poll is anonymous/);
		await expect.poll(() => inputs("papers").length).toBeGreaterThanOrEqual(0);
		await screen.unmount();

		// What the box does is the voting plugin's; here only what follows a vote.
		let onvoted: () => Promise<void>;
		let collect: (blinded: string[]) => Promise<unknown>;
		const Box = (
			_anchor: unknown,
			props: {
				subject: string;
				onvoted: typeof onvoted;
				collect: typeof collect;
			},
		) => {
			expect(props.subject).toBe("Drinks");
			onvoted = props.onvoted;
			collect = props.collect;
		};
		const voted = await page(
			secret,
			{
				papers: () => ({ outcome: "issued" }),
				poll: () => ({ poll: secret }),
			},
			{ "tingbok:ballots": { VoteBox: Box, forgetPapers } },
		);
		expect(await collect!(["x"])).toEqual({ outcome: "issued" });
		expect(voted.inputs("papers")).toEqual([{ id: "x1", blinded: ["x"] }]);
		await onvoted!();
		expect(forgetPapers).not.toHaveBeenCalled();
		voted.answers["poll"] = () => ({
			poll: {
				...secret,
				ballot: undefined,
				state: "ended",
				mayAnswer: false,
				counts: { o1: { yes: 2, maybe: 0 }, o2: { yes: 0, maybe: 0 } },
			},
		});
		await onvoted!();
		expect(forgetPapers).toHaveBeenCalledWith("b1");
		await expect
			.element(voted.screen.getByRole("row", { name: /Tea/ }))
			.toHaveTextContent("Tea 2");
		await voted.screen.unmount();

		const early = await page({ ...secret, ballot: undefined });
		await sees(early.screen, /^The poll is being prepared/);
	});
});

describe("the page of a link", () => {
	const linked = (poll: PollView | undefined, answers: Answers = {}) =>
		show(
			AnswerPage,
			{
				data: {
					params: { token: "shared" },
					output: poll === undefined ? {} : { poll },
				},
			},
			answers,
		);

	it("asks whoever came through the shared link for a name, and gives them their own link", async () => {
		const { screen, answers, inputs } = await linked(
			{ ...DATES, joining: true },
			{ join: () => ({ problem: "name" }) },
		);
		await radio(screen, /April 5/, "Yes").click();
		await radio(screen, /April 9/, "No").click();
		await button(screen, "Send answer").click();
		await alerts(screen, /^Enter your name\.$/);
		await field(screen, "Your name").fill("Gus");
		await expectNoAxeViolations(screen.container);
		const own = { o1: "yes", o2: "no" } as const;
		answers["join"] = () => ({ token: "own" });
		answers["linked"] = () => ({ poll: { ...DATES, own } });
		answers["answer"] = () => ({});
		await button(screen, "Send answer").click();
		await expect
			.element(screen.getByRole("link", { name: /^Keep this link/ }))
			.toHaveAttribute("href", "/p/x/tingbok/polls/answer?token=own");
		expect(inputs("join").at(-1)).toEqual({
			token: "shared",
			name: "Gus",
			answers: own,
		});
		expect(inputs("linked")).toEqual([{ token: "own" }]);
		await expect
			.element(screen.getByLabelText("Your name"))
			.not.toBeInTheDocument();
		// From now on it is an answer like any other.
		await button(screen, "Change answer").click();
		await expect
			.poll(() => inputs("answer"))
			.toEqual([{ token: "own", answers: own }]);
	});

	it("says when it no longer works", async () => {
		const { screen } = await linked(undefined);
		await sees(screen, /^This link no longer works/);
		await expectNoAxeViolations(screen.container);
		await screen.unmount();
		const bare = await show(AnswerPage, { data: { params: {} } });
		await sees(bare.screen, /^This link no longer works/);
	});
});

const MINE: PollView = {
	...DATES,
	mine: true,
	mayAnswer: false,
	counts: { o1: { yes: 0, maybe: 1 }, o2: { yes: 1, maybe: 0 } },
	people: [
		person("Ada", { o1: "maybe", o2: "yes" }),
		person("Dora", undefined, { unreachable: true }),
		person("Gus", { o1: "no", o2: "no" }, { viaLink: true }),
	],
};
const TARGETS = {
	types: [
		{ value: "board", label: "Board" },
		{ value: "club", label: "Club" },
	],
	calendar: true,
	mail: true,
};

describe("the organiser", () => {
	it("chooses a date and plans a meeting for it", async () => {
		await forEachPointer(async () => {
			const { screen, answers, inputs } = await page(MINE, {
				targets: () => TARGETS,
				decide: () => ({ problem: "type" }),
				poll: () => ({
					poll: { ...MINE, state: "decided", chosen: "o2", outcome: "meeting" },
				}),
			});
			// The date that suits most is suggested.
			await expect.element(dateField(screen)).toHaveValue("o2");
			await sees(screen, "No answer yet: Dora");
			await sees(screen, /neither an account nor a mail address.*: Dora$/);
			await screen
				.getByRole("radio", { name: "A meeting: plan a protocol" })
				.click();
			await field(screen, "Meeting type").selectOptions("club");
			await expectNoAxeViolations(screen.container);
			await button(screen, "Choose this date").click();
			await sees(screen, /^Friday, April 9, 2027.*cannot be changed here\.$/);
			await reply(screen, "Cancel");
			expect(inputs("decide")).toEqual([]);
			await button(screen, "Choose this date").click();
			await reply(screen, "Choose this date");
			await alerts(screen, /^Choose a meeting type/);
			expect(inputs("decide")).toEqual([
				{ id: "x1", option: "o2", as: "meeting", typeId: "club" },
			]);
			answers["decide"] = () => ({});
			await button(screen, "Choose this date").click();
			await reply(screen, "Choose this date");
			await sees(screen, "A meeting is planned for it.");
			await screen.unmount();
		});
	});

	it("chooses a date for the calendar, or only tells it", async () => {
		const { screen, inputs } = await page(
			{
				...MINE,
				counts: { o1: { yes: 0, maybe: 0 }, o2: { yes: 0, maybe: 0 } },
			},
			{ targets: () => ({ ...TARGETS, types: [], mail: false }) },
		);
		await expect.element(dateField(screen)).toHaveValue("o1");
		await sees(screen, /^Mail is not set up/);
		await lacks(screen, "A meeting: plan a protocol");
		const choose = async () => {
			await button(screen, "Choose this date").click();
			await reply(screen, "Choose this date");
			await alerts(screen, /^That did not work/);
		};
		await dateField(screen).selectOptions("o2");
		await choose();
		await screen
			.getByRole("radio", { name: "A calendar event that invites everybody" })
			.click();
		await sees(screen, /^People who came through the shared link/);
		expect(pickerLabels).toEqual(["Calendar"]);
		// The picker chooses the default calendar by itself.
		await expect
			.poll(async () => {
				await choose();
				return inputs("decide").at(-1);
			})
			.toEqual({ id: "x1", option: "o2", as: "event", calendarId: "c1" });
		expect(inputs("decide")[0]).toEqual({
			id: "x1",
			option: "o2",
			as: "note",
		});
		await screen.getByRole("radio", { name: /^Only/ }).click();
		await lacks(screen, /^People who came through the shared link/);
	});

	it("cannot make an event before a calendar is chosen, or without the calendar plugin", async () => {
		const idle = () => undefined;
		const { screen, inputs } = await page(
			MINE,
			{ targets: () => TARGETS, decide: () => ({ problem: "calendar" }) },
			{ "builtin:calendar": { CalendarPicker: idle } },
		);
		await screen
			.getByRole("radio", { name: "A calendar event that invites everybody" })
			.click();
		await button(screen, "Choose this date").click();
		await reply(screen, "Choose this date");
		await alerts(screen, /^Choose a calendar\.$/);
		expect(inputs("decide")).toEqual([{ id: "x1", option: "o2", as: "event" }]);
		await screen.unmount();
		const without = await page(MINE, { targets: () => TARGETS }, {});
		await sees(without.screen, "A meeting: plan a protocol");
		await lacks(without.screen, "A calendar event that invites everybody");
		await without.screen.unmount();
		const offline = await page(MINE);
		await alerts(offline.screen, /^That did not work/);
	});

	it("makes, replaces and switches off the link for everybody", async () => {
		const link = "https://t.example.org/p/x/tingbok/polls/answer?token=t";
		const { screen, answers, inputs } = await page(MINE, {
			targets: () => TARGETS,
			link: () => ({ done: true }),
			poll: () => ({ poll: { ...MINE, link } }),
		});
		await sees(screen, "There is no link for everybody.");
		await sees(screen, /^They also see the names/);
		await button(screen, "Make a link").click();
		await expect
			.element(screen.getByRole("link", { name: link }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		await button(screen, "Replace the link").click();
		await reply(screen, "Cancel");
		expect(inputs("link")).toHaveLength(1);
		await button(screen, "Replace the link").click();
		await reply(screen, "Replace the link");
		await expect.poll(() => inputs("link")).toHaveLength(2);
		answers["poll"] = () => ({ poll: { ...MINE, open: false } });
		await button(screen, "Switch off the link").click();
		await reply(screen, "Switch off the link");
		await expect.element(button(screen, "Make a link")).toBeVisible();
		await lacks(screen, /^They also see the names/);
		expect(inputs("link")).toEqual([
			{ id: "x1", on: true },
			{ id: "x1", on: true },
			{ id: "x1", on: false },
		]);
	});

	it("removes somebody who came through the link", async () => {
		const { screen, inputs } = await page(MINE, {
			targets: () => TARGETS,
			removePerson: () => ({ done: false }),
			poll: () => ({ poll: MINE }),
		});
		await button(screen, "Remove Gus").click();
		await sees(screen, /^The answer is deleted/);
		await reply(screen, "Remove");
		await alerts(screen, /^That did not work/);
		expect(inputs("removePerson")).toEqual([{ id: "x1", person: "Gus" }]);
	});

	it("ends and deletes a poll after a question", async () => {
		const { screen, answers, inputs } = await page(MINE, {
			targets: () => TARGETS,
			end: () => ({ done: true }),
			poll: () => ({
				poll: {
					...MINE,
					state: "ended",
					people: [person("Ada", { o1: "maybe", o2: "yes" })],
				},
			}),
		});
		await button(screen, "End the poll").click();
		await sees(screen, /^Nobody can answer any more\. You can choose a date/);
		await reply(screen, "End the poll");
		await expect
			.element(button(screen, "End the poll"))
			.not.toBeInTheDocument();
		await lacks(screen, "Link for everybody");
		await lacks(screen, /^No answer yet/);
		await button(screen, "Delete the poll").click();
		await reply(screen, "Delete the poll");
		await alerts(screen, /^That did not work/);
		answers["remove"] = () => ({ done: true });
		answers["poll"] = () => ({});
		await button(screen, "Delete the poll").click();
		await reply(screen, "Delete the poll");
		await sees(screen, /^This poll does not exist/);
		expect(inputs("remove")).toHaveLength(2);
	});

	it("sees of an anonymous question how many answered, but not who", async () => {
		const { screen } = await page({
			...QUESTION,
			anonymous: true,
			open: false,
			mine: true,
			mayAnswer: false,
			turnout: { answered: 1, asked: 2 },
			people: [person("Ada"), person("Cleo")],
		});
		await sees(screen, "1 of 2 have answered.");
		await sees(screen, "Asked: Ada, Cleo");
		await lacks(screen, "Choose the date");
		await lacks(screen, "Link for everybody");
		await button(screen, "End the poll").click();
		await sees(screen, /Everybody who was asked gets a mail/);
		await reply(screen, "Cancel");
		await expectNoAxeViolations(screen.container);
	});
});

describe("the form for a new poll", () => {
	const FORM = { timeZone: "Europe/Berlin", mail: true };
	const SELF = { value: "person:P-1", label: "Eva Editor" };
	const form = (answers: Answers, plugins = EXPORTS) =>
		show(NewPage, {}, answers, plugins);
	const start = (screen: Screen) => button(screen, "Start the poll").click();
	const slot = (screen: Screen, number: number) => {
		const group = screen.getByRole("group", {
			name: `Date ${number}`,
			exact: true,
		});
		const fill = (name: string, text: string) =>
			group.getByLabelText(name, { exact: false }).first().fill(text);
		return { fill };
	};

	it("starts a poll about dates and opens it", async () => {
		using links = linksFollowed();
		const { screen, answers, inputs } = await form({
			form: () => ({ ...FORM, self: SELF }),
			create: () => ({ problem: "slot" }),
		});
		await sees(screen, /time zone Europe\/Berlin/);
		await expectNoAxeViolations(screen.container);
		await field(screen, "Title").fill("Summer party");
		await start(screen);
		await alerts(screen, /^Give each date a day and a time\.$/);
		expect(inputs("create")).toEqual([
			{
				kind: "dates",
				title: "Summer party",
				body: "",
				options: [{ start: "" }, { start: "" }],
				anonymous: false,
				multiple: false,
				open: true,
				people: ["person:P-1"],
				addresses: [],
				link: false,
			},
		]);
		const first = slot(screen, 1);
		await first.fill("Day", "2027-04-05");
		await first.fill("From", "18:00");
		await first.fill("To (optional)", "20:00");
		const second = slot(screen, 2);
		await second.fill("Day", "2027-04-09");
		await second.fill("From", "20:00");
		await second.fill("To (optional)", "01:00");
		await button(screen, "Add a date").click();
		await button(screen, "Remove date 3").click();
		await button(screen, "Add a date").click();
		// A new date starts with the times of the last one.
		const third = slot(screen, 3);
		await third.fill("Day", "2027-04-10");
		await third.fill("To (optional)", "");
		await screen
			.getByRole("checkbox", { name: "Make a link for everybody" })
			.click();
		await sees(screen, /^They also see the names/);
		await screen
			.getByRole("checkbox", { name: /^Everybody who is asked sees/ })
			.click();
		await lacks(screen, /^They also see the names/);
		answers["create"] = () => ({ id: "x9" });
		await start(screen);
		await expect
			.poll(() => links.followed)
			.toEqual(["/x/tingbok/polls/poll?id=x9"]);
		expect(inputs("create").at(-1)).toMatchObject({
			options: [
				{ start: "2027-04-05T18:00", end: "2027-04-05T20:00" },
				{ start: "2027-04-09T20:00", end: "2027-04-10T01:00" },
				{ start: "2027-04-10T20:00" },
			],
			open: false,
			link: true,
		});
	});

	it("starts a question, anonymous or with several answers", async () => {
		await forEachPointer(async () => {
			const { screen, inputs } = await form({
				form: () => FORM,
				create: () => ({ problem: "nobody" }),
			});
			await screen.getByRole("radio", { name: "Ask a question" }).click();
			await screen.getByRole("radio", { name: "Find a date" }).click();
			await expect.element(button(screen, "Add a date")).toBeVisible();
			await screen.getByRole("radio", { name: "Ask a question" }).click();
			await field(screen, "Title").fill("Drinks");
			await field(screen, "Text").first().fill("For the party.");
			await field(screen, "Answers to choose from").fill("Tea\n\nCoffee");
			await screen
				.getByRole("checkbox", { name: "Several answers are allowed" })
				.click();
			await button(screen, "Pick Cleo").click();
			await field(screen, "Mail addresses of others").fill(
				"Emil <emil@x.example>",
			);
			await expectNoAxeViolations(screen.container);
			await start(screen);
			await alerts(screen, /^Choose who is asked/);
			// The stand-in for the picker sends the form as well, so only the last request counts.
			await expect
				.poll(() => inputs("create").at(-1))
				.toMatchObject({
					kind: "question",
					body: "For the party.",
					options: [{ label: "Tea" }, { label: "Coffee" }],
					multiple: true,
					people: ["person:P-33"],
					addresses: [{ address: "emil@x.example", name: "Emil" }],
				});
			await screen
				.getByRole("checkbox", { name: "Anonymous", exact: true })
				.click();
			for (const name of [/^Several answers/, /^Make a link/, /^Everybody who/])
				await expect
					.element(screen.getByRole("checkbox", { name }))
					.not.toBeInTheDocument();
			await screen.unmount();
		});
	});

	it("checks the addresses and the deadline before it asks the server", async () => {
		const { screen, inputs } = await form({
			form: () => ({ ...FORM, mail: false }),
		});
		await sees(screen, /^Mail is not set up/);
		const addresses = field(screen, "Mail addresses of others");
		await addresses.fill("Emil");
		await start(screen);
		await alerts(screen, /^This line is not a mail address: Emil$/);
		await addresses.fill("");
		const until = screen.getByRole("group", {
			name: "Answer until (optional)",
		});
		await until.getByLabelText("Day").first().fill("2027-03-28");
		await start(screen);
		await alerts(screen, /must be complete/);
		expect(inputs("create")).toEqual([]);
		await until.getByLabelText("Time").first().fill("18:00");
		await start(screen);
		await alerts(screen, /^That did not work/);
		expect(inputs("create")[0]).toMatchObject({ deadline: "2027-03-28T18:00" });
	});

	it("needs the server, but not the directory", async () => {
		const { screen } = await form({});
		await sees(screen, /^That did not work/);
		await screen.unmount();
		const without = await form({ form: () => FORM }, {});
		await sees(without.screen, "Who is asked");
		await lacks(without.screen, "People and groups");
	});

	it("takes a limited number of dates", async () => {
		const { screen } = await form({ form: () => FORM });
		await expect.element(button(screen, "Add a date")).toBeEnabled();
		for (let count = 2; count < OPTIONS_MAX; count += 1)
			await button(screen, "Add a date").click();
		await expect.element(button(screen, "Add a date")).toBeDisabled();
	});
});
