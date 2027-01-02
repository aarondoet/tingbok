import { RSABSSA } from "@cloudflare/blindrsa-ts";
import type { PluginId } from "@tingbok/plugin-sdk";
import type { LiveListener } from "@tingbok/plugin-sdk/client";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { type Locator, userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import {
	type BallotView,
	OPEN_PROBLEMS,
	type Overview,
	type Prepared,
} from "./actions.ts";
import client from "./client.ts";
import { problemText } from "./labels.ts";
import { CAST_PATH } from "./paper-format.ts";
import { keepPapers, readPapers } from "./papers.ts";
import type { VoteBoxProps } from "./types.ts";
import VoteBox from "./VoteBox.svelte";
import VoteOnMotion from "./VoteOnMotion.svelte";
import VotesPage from "./VotesPage.svelte";
import VotesPanel from "./VotesPanel.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:ballots" as PluginId;

let locale = "en";
beforeEach(() => {
	locale = "en";
	localStorage.clear();
	setContextProvider(() => ({ locale, sources: [0], epoch: 0 }));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	setContextProvider(() => undefined);
});

type Answers = Record<string, (input: never) => unknown>;

/** Renders a component of the plugin with its actions answered by `answers`; the answers may change later. */
async function show(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	component: Component<any>,
	props: Record<string, unknown>,
	answers: Answers = {},
) {
	const calls: { action: string; input: unknown }[] = [];
	/** The topics the page listens to now. */
	const topics: { topic: string; params: unknown; listener: LiveListener }[] =
		[];
	const runtime = {
		slots: () => [],
		live: {
			follow: (topic: string, params: unknown, listener: LiveListener) => {
				const entry = { topic, params, listener };
				topics.push(entry);
				return () => void topics.splice(topics.indexOf(entry), 1);
			},
		},
		callAction: async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			const answer = answers[action];
			if (answer === undefined) throw new Error(`No answer for ${action}`);
			return answer(input as never);
		},
	};
	const screen = await render(Provide, {
		props: {
			runtime: runtime as never,
			scope: ID,
			target: WithConfirmations,
			props: { component, ...props },
		},
	});
	return {
		screen,
		topics,
		inputs: (action: string) =>
			calls.filter((call) => call.action === action).map(({ input }) => input),
	};
}
type Screen = Awaited<ReturnType<typeof show>>["screen"];

const button = (screen: Screen, name: string | RegExp) =>
	screen.getByRole("button", { name, exact: true });
const sees = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text).first()).toBeVisible();

/** Waits until the element's text contains this: the browser layer's own matcher compares whole strings. */
const reads = (locator: Locator, text: string | RegExp) =>
	expect.poll(() => locator.element().textContent).toMatch(text);

const BALLOT: BallotView = {
	id: "b1",
	motionId: "M-1",
	question: "We buy a new coffee machine.",
	mode: "named",
	state: "open",
	weighted: false,
	heads: 3,
	voted: 1,
};
type Voters = NonNullable<BallotView["voters"]>;
const voter = (
	personId: string,
	name: string,
	over: Partial<Voters[number]> = {},
): Voters[number] => ({
	personId,
	name,
	heads: 1,
	weight: 1,
	hasAccount: true,
	status: "missing",
	...over,
});
const VOTERS = [
	voter("P-1", "Ada Adler", { status: "voted" }),
	voter("P-2", "Ben Brandt", { heads: 2 }),
	voter("P-3", "Cleo Curie", { hasAccount: false }),
];
const PREPARED: Prepared = {
	locked: false,
	motions: [
		{
			motionId: "M-1",
			body: "We buy a new coffee machine.",
			decided: false,
			voted: false,
			weighted: false,
		},
		{
			motionId: "M-2",
			body: "Long ".repeat(30),
			decided: false,
			voted: true,
			weighted: false,
		},
		{
			motionId: "M-3",
			body: "Already done",
			decided: true,
			voted: true,
			weighted: false,
		},
	],
	voters: VOTERS,
};

const overview = (
	ballots: BallotView[],
	over: Partial<Overview> = {},
): Overview => ({
	slug: "board-1",
	live: true,
	canEdit: false,
	readsAll: true,
	ballots,
	...over,
});

/** The page with these ballots; `now.answer` is what the server says when it is asked again. */
async function page(
	first: Overview,
	answers: Answers = {},
	params: Record<string, string> = {},
) {
	const now = { answer: first };
	// In the caller's object, so that a test can change an answer later.
	answers["overview"] ??= () => now.answer;
	answers["prepare"] ??= () => PREPARED;
	const shown = await show(
		VotesPage,
		{ data: { params: { protocol: "p1", ...params }, output: first } },
		answers,
	);
	return { ...shown, now };
}

it("adds the page, the panel of a protocol and the link under a motion", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	const shared = client.setup({ ui: { route: add, slot: add } } as never);
	expect(await loaded(shared)).toEqual({
		VoteBox,
		forgetPapers: expect.any(Function),
	});
	expect(await loaded(added)).toEqual([
		["/votes", VotesPage, { title: expect.anything() }],
		["protocol.sidebar", VotesPanel, { order: 12 }],
		["block.actions:motion", VoteOnMotion],
		["block.actions:decision", VoteOnMotion],
	]);
});

describe("the link under a motion", () => {
	it("leads to the votes, once the motion has a number", async () => {
		const { screen } = await show(VoteOnMotion, {
			protocolId: "p1",
			attributes: { id: "M-7" },
		});
		await expect
			.element(screen.getByRole("link", { name: "Vote on M-7" }))
			.toHaveAttribute(
				"href",
				"/x/tingbok/ballots/votes?protocol=p1&motion=M-7",
			);
		await expectNoAxeViolations(screen.container);
		await screen.unmount();
		const without = await show(VoteOnMotion, {
			protocolId: "p1",
			attributes: {},
		});
		expect(without.screen.getByRole("link").query()).toBeNull();
	});
});

describe("the panel of a protocol", () => {
	const panel = (answer: () => unknown) =>
		show(VotesPanel, { protocolId: "p1" }, { overview: answer });
	const mine = { personId: "P-1", heads: 1 };

	it("invites a voter who has not voted, in both languages and pointer modes", async () => {
		const open = overview([{ ...BALLOT, mine: { ...mine, status: "open" } }]);
		for (const [language, name] of [
			["en", "Vote now"],
			["de", "Jetzt abstimmen"],
		] as const) {
			locale = language;
			await forEachPointer(async () => {
				const { screen } = await panel(() => open);
				await expect
					.element(screen.getByRole("link", { name }))
					.toHaveAttribute("href", "/x/tingbok/ballots/votes?protocol=p1");
				await expectNoAxeViolations(screen.container);
				await screen.unmount();
			});
		}
	});

	it("leads whoever has voted, or runs the votes, to the page", async () => {
		for (const answer of [
			overview([{ ...BALLOT, mine: { ...mine, status: "done" } }]),
			overview([], { canEdit: true }),
		]) {
			const { screen } = await panel(() => answer);
			await expect
				.element(screen.getByRole("link", { name: "Go to the votes" }))
				.toBeVisible();
			await screen.unmount();
		}
	});

	it("takes no space without an open vote, and when the server does not answer", async () => {
		for (const answer of [
			() => overview([{ ...BALLOT, state: "closed" }]),
			() => overview([], { canEdit: true, live: false }),
			() => Promise.reject(new Error("offline")),
		]) {
			const { screen, inputs } = await panel(answer);
			await vi.waitFor(() => expect(inputs("overview")).toHaveLength(1));
			await expect.element(screen.getByRole("heading")).not.toBeInTheDocument();
			await screen.unmount();
		}
	});
});

describe("the page of the votes", () => {
	it("says that there are none, with the way back to the protocol", async () => {
		const { screen } = await page(overview([]));
		await sees(screen, "There are no votes here yet.");
		await expect
			.element(screen.getByRole("link", { name: "Back to the protocol" }))
			.toHaveAttribute("href", "/protocols/board-1");
		await expectNoAxeViolations(screen.container);
	});

	it("loads the votes itself when the page came without them", async () => {
		const { screen, inputs } = await show(
			VotesPage,
			{ data: { params: {} } },
			{ overview: () => ({ live: false, canEdit: false, ballots: [] }) },
		);
		await sees(screen, "There are no votes here yet.");
		expect(inputs("overview")).toEqual([{ protocol: "" }]);
	});

	it("shows a result, by weight as well where that was counted", async () => {
		const closed: BallotView = {
			...BALLOT,
			state: "closed",
			mode: "counts",
			question: "",
			voted: 4,
			written: "written",
			result: {
				counts: { for: 2, against: 1, abstain: 1 },
				weightedVotes: "120/30/10",
			},
		};
		const { screen } = await page(overview([closed]));
		await sees(screen, "2 for, 1 against, 1 abstentions");
		await sees(screen, /By weight.*120\/30\/10/);
		await expectNoAxeViolations(screen.container);
	});

	it("shows two votes on the same motion without landmarks of the same name", async () => {
		const { screen } = await page(
			overview([
				BALLOT,
				{
					...BALLOT,
					id: "b0",
					state: "closed",
					result: { counts: { for: 1, against: 1, abstain: 0 } },
				},
			]),
		);
		await expect
			.poll(() =>
				screen.getByRole("article", { name: "Vote on M-1" }).elements(),
			)
			.toHaveLength(2);
		await expectNoAxeViolations(screen.container);
	});

	it("asks again when the server says that something changed, and seldom by itself then", async () => {
		vi.useFakeTimers();
		const wait = (seconds: number) =>
			vi.advanceTimersByTimeAsync(seconds * 1000);
		const { inputs, topics, now } = await page(overview([BALLOT]));
		const asked = () => inputs("overview").length;
		expect(topics).toMatchObject([
			{ topic: "tingbok:ballots/protocol", params: { protocolId: "p1" } },
		]);
		topics[0]!.listener.connected(true);
		await wait(14);
		expect(asked()).toBe(0);
		topics[0]!.listener.changed();
		await wait(1);
		expect(asked()).toBeGreaterThan(0);

		now.answer = overview([]);
		await wait(15);
		const before = asked();
		await wait(59);
		expect(asked()).toBe(before);
		await wait(1);
		expect(asked()).toBe(before + 1);
		// Without the connection it asks by itself again.
		topics[0]!.listener.connected(false);
		await wait(10);
		expect(asked()).toBe(before + 2);
	});

	it("listens only to their own votes for a reader of the public version, and to nothing without a person", async () => {
		const { topics } = await page(
			overview([], { readsAll: false, personId: "P-1" }),
		);
		expect(topics).toMatchObject([
			{ topic: "tingbok:ballots/voter", params: { personId: "P-1" } },
		]);
		const stranger = await page(overview([], { readsAll: false }));
		expect(stranger.topics).toEqual([]);
	});

	it("asks again every few seconds while a vote is open and the server cannot tell, rarely before one, and never after the end", async () => {
		vi.useFakeTimers();
		const wait = (seconds: number) =>
			vi.advanceTimersByTimeAsync(seconds * 1000);
		let isVisible = true;
		vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
			isVisible ? "visible" : "hidden",
		);
		const { inputs, now } = await page(overview([]));
		const asked = () => inputs("overview").length;
		await wait(9.9);
		expect(asked()).toBe(0);
		now.answer = overview([BALLOT]);
		await wait(0.2);
		expect(asked()).toBe(1);
		await wait(3);
		expect(asked()).toBe(2);
		// Nobody looks at the page.
		isVisible = false;
		await wait(30);
		expect(asked()).toBe(2);
		isVisible = true;
		now.answer = overview([], { live: false });
		await wait(3);
		expect(asked()).toBe(3);
		await wait(3600);
		expect(asked()).toBe(3);
		vi.restoreAllMocks();
	});

	it("says when the votes could not be loaded again", async () => {
		vi.useFakeTimers();
		let isOffline = true;
		const { screen } = await page(overview([]), {
			overview: () => {
				if (isOffline) throw new Error("offline");
				return overview([]);
			},
		});
		await vi.advanceTimersByTimeAsync(10_000);
		const warning = screen.getByText("The votes could not be loaded.", {
			exact: false,
		});
		await expect.element(warning).toBeVisible();
		isOffline = false;
		await vi.advanceTimersByTimeAsync(10_000);
		await expect.element(warning).not.toBeInTheDocument();
	});
});

describe("voting by name", () => {
	const mine = { personId: "P-1", heads: 1, status: "open" } as const;

	it("asks once more, and then shows that the vote was cast", async () => {
		await forEachPointer(async () => {
			const { screen, inputs, now } = await page(
				overview([{ ...BALLOT, mine }]),
				{ vote: () => ({ outcome: "counted" }) },
			);
			await sees(screen, "We buy a new coffee machine.");
			await sees(screen, "1 of 3 votes cast.");
			await expectNoAxeViolations(screen.container);
			await button(screen, "Against").click();
			const dialog = screen.getByRole("dialog");
			await reads(dialog, "Vote “Against” on M-1?");
			await expectNoAxeViolations(screen.container);
			await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
			expect(inputs("vote")).toEqual([]);

			now.answer = overview([{ ...BALLOT, mine: { ...mine, status: "done" } }]);
			await button(screen, "For").click();
			await button(screen, "Cast this vote").click();
			await sees(screen, "Your vote has been cast.");
			expect(inputs("vote")).toEqual([
				{ protocol: "p1", ballot: "b1", option: "for" },
			]);
			expect(button(screen, "For").query()).toBeNull();
			await screen.unmount();
		});
	});

	it("says for how many people the vote counts", async () => {
		const { screen } = await page(
			overview([{ ...BALLOT, mine: { ...mine, heads: 3 } }]),
		);
		await sees(screen, /Your vote counts 3 times/);
	});

	it("says when the vote did not count, or no answer came", async () => {
		const answers: Answers = { vote: () => ({ outcome: "closed" }) };
		const { screen } = await page(overview([{ ...BALLOT, mine }]), answers);
		const cast = async () => {
			await button(screen, "Abstain").click();
			await button(screen, "Cast this vote").click();
		};
		await cast();
		await sees(screen, /Your vote was not counted/);
		answers["vote"] = () => Promise.reject(new Error("offline"));
		await cast();
		await sees(screen, /No answer arrived/);
	});
});

const suite = RSABSSA.SHA384.PSS.Deterministic();
const encode = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
const decode = (text: string) =>
	Uint8Array.from(
		atob(text.replaceAll("-", "+").replaceAll("_", "/")),
		(char) => char.charCodeAt(0),
	);

/** A server that signs papers and counts them, as `engine.ts` does. */
async function secretBallot(heads = 1) {
	const keys = await suite.generateKey({
		modulusLength: 2048,
		publicExponent: Uint8Array.from([1, 0, 1]),
	});
	const publicKey = encode(
		new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey)),
	);
	const view = (status: "open" | "done"): BallotView => ({
		...BALLOT,
		mode: "secret",
		mine: { personId: "P-1", heads, status, publicKey },
	});
	const sign = async ({ blinded }: { blinded: string[] }) => ({
		outcome: "issued",
		signatures: await Promise.all(
			blinded.map(async (value) =>
				encode(await suite.blindSign(keys.privateKey, decode(value))),
			),
		),
	});
	/** The votes that arrived at the public route. */
	const cast: { token: string; signature: string; option: string }[] = [];
	const route = { outcome: "counted", isDown: false };
	const real = globalThis.fetch;
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		if (url !== CAST_PATH) return real(url, init);
		if (route.isDown) throw new TypeError("offline");
		const vote = JSON.parse(init.body as string) as (typeof cast)[number];
		expect(
			await suite.verify(
				keys.publicKey,
				decode(vote.signature),
				decode(vote.token),
			),
		).toBe(true);
		cast.push(vote);
		return Response.json({ outcome: route.outcome });
	});
	return { view, sign, cast, route };
}
const vote = async (screen: Screen, option: string) => {
	await button(screen, option).click();
	await button(screen, "Cast this vote").click();
};

describe("voting in secret", () => {
	it("collects a paper when the ballot is shown, and votes with it later", async () => {
		const { view, sign, cast } = await secretBallot();
		const { screen, inputs } = await page(overview([view("open")]), {
			papers: sign,
		});
		await sees(screen, /This vote is secret/);
		await expectNoAxeViolations(screen.container);
		expect(inputs("papers")).toHaveLength(1);
		expect(cast).toEqual([]);
		await vote(screen, "Against");
		await sees(screen, "Your vote has been cast.");
		expect(cast).toMatchObject([{ option: "against" }]);
		// Nothing that was signed with the voter's name shows up with the vote.
		expect(JSON.stringify(inputs("papers"))).not.toContain(cast[0]!.token);
		await screen.unmount();

		// The page is opened again: the paper is used up.
		const again = await page(overview([view("done")]));
		await sees(again.screen, "Your vote has been cast.");
	});

	it("gives one vote for each person represented", async () => {
		const { view, sign, cast } = await secretBallot(2);
		const { screen } = await page(overview([view("open")]), { papers: sign });
		await sees(screen, /^Vote 1 of 2/);
		await vote(screen, "For");
		await sees(screen, /^Vote 2 of 2/);
		await vote(screen, "Abstain");
		await sees(screen, "Your vote has been cast.");
		expect(cast.map(({ option }) => option)).toEqual(["for", "abstain"]);
		expect(new Set(cast.map(({ token }) => token)).size).toBe(2);
	});

	it("sends the same paper again when no answer came", async () => {
		const { view, sign, cast, route } = await secretBallot();
		const { screen } = await page(overview([view("open")]), { papers: sign });
		route.isDown = true;
		await vote(screen, "For");
		await sees(screen, /No answer arrived/);
		route.isDown = false;
		route.outcome = "already";
		await vote(screen, "For");
		await sees(screen, "Your vote has been cast.");
		expect(cast).toHaveLength(1);
	});

	it("keeps the paper when the vote is over, and asks for the same signature after a lost answer", async () => {
		const { view, sign, route } = await secretBallot();
		const answers: Answers = {
			papers: () => Promise.reject(new Error("offline")),
		};
		const { screen, inputs } = await page(overview([view("open")]), answers);
		await sees(screen, "Your ballot paper could not be prepared.");
		await expectNoAxeViolations(screen.container);
		answers["papers"] = sign;
		await button(screen, "Try again").click();
		await expect.element(button(screen, "For")).toBeEnabled();
		const [first, second] = inputs("papers");
		expect(second).toEqual(first);
		route.outcome = "closed";
		await vote(screen, "For");
		await sees(screen, /Your vote was not counted/);
		await expect.element(button(screen, "For")).toBeEnabled();
	});

	it("makes one set of papers in two tabs", async () => {
		const { view, sign } = await secretBallot();
		const answers = { papers: sign };
		const [first, second] = await Promise.all([
			page(overview([view("open")]), answers),
			page(overview([view("open")]), answers),
		]);
		for (const { screen } of [first, second]) {
			await expect
				.element(
					screen.getByRole("group", { name: "Your vote on M-1" }).first(),
				)
				.toBeVisible();
		}
		expect([
			...first.inputs("papers"),
			...second.inputs("papers"),
		]).toHaveLength(1);
	});

	it("says that the papers are in another browser", async () => {
		const { view } = await secretBallot();
		const text = /in another browser or on another device/;
		const there = await page(overview([view("done")]));
		await sees(there.screen, text);
		await there.screen.unmount();
		// Collected elsewhere since the page was loaded.
		const since = await page(overview([view("open")]), {
			papers: () => ({ outcome: "already" }),
		});
		await sees(since.screen, text);
		await since.screen.unmount();
		localStorage.clear();
		const closed = await page(overview([view("open")]), {
			papers: () => ({ outcome: "closed" }),
		});
		await sees(closed.screen, "Your ballot paper could not be prepared.");
	});

	it("forgets the papers of a ballot that is over", async () => {
		const used = [{ state: "used" }] as const;
		const [here, other] = ["b1", "b2"].map((ballot) => ({
			ballot,
			personId: "P-1",
		})) as [
			{ ballot: string; personId: string },
			{ ballot: string; personId: string },
		];
		keepPapers(localStorage, here, used);
		keepPapers(localStorage, other, used);
		await page(overview([{ ...BALLOT, state: "closed", mode: "secret" }]));
		await vi.waitFor(() =>
			expect(readPapers(localStorage, "b1", "P-1")).toBeUndefined(),
		);
		expect(readPapers(localStorage, "b2", "P-1")).toEqual(used);
	});
});

describe("the voting box in another plugin", () => {
	const options = [
		{ id: "red", label: "Red" },
		{ id: "blue", label: "Light blue" },
	];
	const box = (over: Partial<VoteBoxProps>, own: object = {}) =>
		show(VoteBox, {
			ballot: {
				ballotId: "b9",
				mode: "named",
				options,
				personId: "P-1",
				heads: 1,
				status: "open",
				...own,
			},
			subject: "The colour of the shed",
			...over,
		});

	it("offers the options of that plugin and sends the vote through it", async () => {
		await forEachPointer(async () => {
			const votes: string[] = [];
			const vote = vi.fn(async (option: string) => {
				votes.push(option);
				return { outcome: "counted" as const };
			});
			const onvoted = vi.fn();
			const { screen } = await box({ vote, onvoted });
			await expect
				.element(
					screen.getByRole("group", {
						name: "Your vote on The colour of the shed",
					}),
				)
				.toBeVisible();
			expect(button(screen, "For").query()).toBeNull();
			await expectNoAxeViolations(screen.container);
			await button(screen, "Light blue").click();
			await reads(
				screen.getByRole("dialog"),
				"Vote “Light blue” on The colour of the shed?",
			);
			await button(screen, "Cast this vote").click();
			await vi.waitFor(() => expect(onvoted).toHaveBeenCalledOnce());
			expect(votes).toEqual(["blue"]);
			await screen.unmount();
		});
	});

	it("lets a vote be changed where the ballot allows it", async () => {
		await forEachPointer(async () => {
			const votes: string[] = [];
			const { screen } = await box(
				{
					vote: async (option) => {
						votes.push(option);
						return { outcome: "counted" };
					},
				},
				{ changeable: true, status: "done", choice: "red" },
			);
			await sees(screen, /^Your vote: “Red”\./);
			await expect
				.element(button(screen, "Red"))
				.toHaveAttribute("aria-pressed", "true");
			await expectNoAxeViolations(screen.container);
			await button(screen, "Light blue").click();
			await sees(screen, "You can change your vote until the vote is over.");
			await button(screen, "Cast this vote").click();
			await sees(screen, /^Your vote: “Light blue”\./);
			await expect
				.element(button(screen, "Red"))
				.toHaveAttribute("aria-pressed", "false");
			expect(votes).toEqual(["blue"]);
			await screen.unmount();
		});
	});

	it("says when the ballot does not have the option", async () => {
		const { screen } = await box({
			vote: async () => ({ outcome: "invalid" }),
		});
		await button(screen, "Red").click();
		await button(screen, "Cast this vote").click();
		await sees(screen, /does not have the option you chose/);
	});

	it("casts a secret vote without showing it to that plugin", async () => {
		const { view, sign, cast } = await secretBallot();
		const { publicKey } = view("open").mine!;
		const seen: unknown[] = [];
		const { screen } = await box(
			{
				collect: (blinded) => {
					seen.push(blinded);
					return sign({ blinded }) as never;
				},
				onvoted: (...args: unknown[]) => void seen.push(args),
			},
			{ mode: "secret", publicKey },
		);
		await vote(screen, "Red");
		await sees(screen, "Your vote has been cast.");
		expect(cast).toMatchObject([{ option: "red" }]);
		const told = JSON.stringify(seen);
		expect(told).not.toContain(cast[0]!.token);
		// As a word of its own: the letters can stand by chance within a blinded paper, which is random.
		expect(told).not.toMatch(/(?<![\w-])red(?![\w-])/);

		const { forgetPapers } = client.setup({
			ui: { route: () => {}, slot: () => {} },
		} as never) as { forgetPapers: (ballotId: string) => void };
		expect(readPapers(localStorage, "b9", "P-1")).toBeDefined();
		forgetPapers("b9");
		expect(readPapers(localStorage, "b9", "P-1")).toBeUndefined();
	});
});

describe("running a vote", () => {
	const running = (ballot: Partial<BallotView>) =>
		overview([{ ...BALLOT, voters: VOTERS, ...ballot }], { canEdit: true });

	it("counts in the room with large buttons and keys, and closes with the counts", async () => {
		await forEachPointer(async () => {
			const { screen, inputs } = await page(running({ mode: "counts" }), {
				close: () => ({ outcome: "closed" }),
				write: () => ({ written: true }),
			});
			await expectNoAxeViolations(screen.container);
			const undo = button(screen, "Take the last one back");
			await expect.element(undo).toBeDisabled();
			await button(screen, "For +1").click();
			await userEvent.keyboard("1123{Backspace}{Control>}1{/Control}x");
			const field = (name: string) =>
				screen.getByRole("textbox", { name, exact: true });
			await expect.element(field("For")).toHaveValue("3");
			await expect.element(field("Against")).toHaveValue("1");
			await expect.element(field("Abstain")).toHaveValue("0");
			await undo.click();
			await expect.element(field("Against")).toHaveValue("0");
			await field("Against").fill("2");

			await button(screen, "Close the vote").click();
			const dialog = screen.getByRole("dialog");
			await reads(dialog, "3 for, 2 against, 0 abstentions");
			await reads(
				dialog,
				"You counted 5 votes, but the attendance lists only 3",
			);
			await dialog.getByRole("button", { name: "Close the vote" }).click();
			await vi.waitFor(() =>
				expect(inputs("close")).toEqual([
					{
						protocol: "p1",
						ballot: "b1",
						counts: { for: 3, against: 2, abstain: 0 },
					},
				]),
			);
			// The protocol gets the result at once.
			await vi.waitFor(() =>
				expect(inputs("write")).toEqual([{ protocol: "p1", ballot: "b1" }]),
			);
			await screen.unmount();
		});
	});

	it("takes nothing back that a typed number already removed", async () => {
		const { screen } = await page(running({ mode: "counts" }));
		await button(screen, "For +1").click();
		await userEvent.keyboard("{Backspace}{Backspace}");
		const field = screen.getByRole("textbox", { name: "For", exact: true });
		await expect.element(field).toHaveValue("0");
		await button(screen, "For +1").click();
		await field.fill("0");
		await button(screen, "Take the last one back").click();
		await expect.element(field).toHaveValue("0");
	});

	it("asks for the weights where the category counts them", async () => {
		const { screen, inputs } = await page(
			running({ mode: "counts", weighted: true, voters: [] }),
			{ close: () => ({ outcome: "closed" }) },
		);
		const weights = screen.getByRole("group", { name: "Votes by weight" });
		await weights.getByRole("textbox", { name: "For" }).fill("a lot");
		await button(screen, "Close the vote").click();
		await sees(screen, /Enter whole numbers only/);
		await weights.getByRole("textbox", { name: "For" }).fill("120");
		await expectNoAxeViolations(screen.container);
		await button(screen, "Close the vote").click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Close the vote" })
			.click();
		await vi.waitFor(() =>
			expect(inputs("close")).toMatchObject([{ weightedVotes: "120/0/0" }]),
		);
	});

	it("refuses numbers that are none", async () => {
		const { screen } = await page(running({ mode: "counts" }));
		await screen.getByRole("textbox", { name: "For", exact: true }).fill("-1");
		await button(screen, "Close the vote").click();
		await sees(screen, /Enter whole numbers only/);
		expect(screen.getByRole("dialog").query()).toBeNull();
	});

	it("calls the roll with the keys, from one voter to the next", async () => {
		await forEachPointer(async () => {
			const { screen, inputs, now } = await page(running({}), {
				enter: ({ person, option }: { person: string; option: "for" }) => {
					now.answer = running({
						voters: now.answer.ballots[0]!.voters!.map((entry) =>
							entry.personId === person
								? option === null
									? voter(person, entry.name)
									: { ...entry, status: "entered", option }
								: entry,
						),
					});
					return { outcome: "counted" };
				},
			});
			await sees(screen, "Has voted");
			await sees(screen, "Ben Brandt (2 votes)");
			await expectNoAxeViolations(screen.container);
			const of = (name: string, option: string) =>
				screen
					.getByRole("group", { name })
					.getByRole("button", { name: option, exact: true });
			(of("Ben Brandt", "For").element() as HTMLElement).focus();
			await userEvent.keyboard("{Alt>}1{/Alt}x2");
			await expect.element(of("Cleo Curie", "For")).toHaveFocus();
			await userEvent.keyboard("3");
			await expect
				.element(of("Ben Brandt", "Against"))
				.toHaveAttribute("aria-pressed", "true");
			await expect
				.element(of("Cleo Curie", "Abstain"))
				.toHaveAttribute("aria-pressed", "true");
			// The key for what is chosen already only goes on; a click takes the vote back.
			await userEvent.keyboard("3");
			await of("Cleo Curie", "Abstain").click();
			await expect
				.element(of("Cleo Curie", "Abstain"))
				.toHaveAttribute("aria-pressed", "false");
			expect(
				(inputs("enter") as { person: string; option: string }[]).map(
					({ person, option }) => [person, option],
				),
			).toEqual([
				["P-2", "against"],
				["P-3", "abstain"],
				["P-3", null],
			]);
			await screen.unmount();
		});
	});

	it("says when an entered vote was refused or not stored", async () => {
		const answers: Answers = { enter: () => ({ outcome: "already" }) };
		const { screen } = await page(running({ mode: "roll-call" }), answers);
		const first = button(screen, "For").first();
		await first.click();
		await sees(screen, /This vote was not stored/);
		await expect.element(first).toHaveAttribute("aria-pressed", "false");
		answers["enter"] = () => Promise.reject(new Error("offline"));
		await first.click();
		await sees(screen, /This vote was not stored/);
	});

	it("adds votes on paper to a secret vote, and says when they are too many", async () => {
		const secret = (first: Voters[number]["status"]) =>
			running({
				mode: "secret",
				voters: [
					voter("P-1", "Ada Adler", { status: "papers" }),
					voter("P-2", "Ben Brandt", { heads: 2, status: first }),
				],
			});
		const outcomes = ["too-many", "gone"];
		const { screen, inputs, now } = await page(secret("missing"), {
			close: () => {
				if (outcomes.length === 0) throw new Error("offline");
				return { outcome: outcomes.shift() };
			},
		});
		await sees(screen, /Up to 2 votes can be cast on paper/);
		await screen.getByText("Voters (3 votes)").click();
		await sees(screen, "votes on a device");
		await expectNoAxeViolations(screen.container);
		const close = async () => {
			await button(screen, "Close the vote").click();
			await screen
				.getByRole("dialog")
				.getByRole("button", { name: "Close the vote" })
				.click();
		};
		await button(screen, "Against +1").click();
		await close();
		await sees(screen, /more votes on paper than/);
		// Everybody has a paper on a device now, so there is nothing to count.
		now.answer = secret("papers");
		await close();
		await sees(screen, "This vote is already over.");
		await expect.element(button(screen, "Against +1")).not.toBeInTheDocument();
		await close();
		await sees(screen, "That did not work. Try again.");
		expect(inputs("close")).toEqual([
			expect.objectContaining({ counts: { for: 0, against: 1, abstain: 0 } }),
			expect.objectContaining({ counts: { for: 0, against: 1, abstain: 0 } }),
			{ protocol: "p1", ballot: "b1" },
		]);
	});

	it("discards a vote after a confirmation, and says when that failed", async () => {
		const answers: Answers = {
			cancel: () => Promise.reject(new Error("offline")),
		};
		const { screen, inputs, now } = await page(running({}), answers);
		const discard = button(screen, "Discard the vote");
		const dialog = screen.getByRole("dialog");
		const confirm = dialog.getByRole("button", { name: "Discard the vote" });
		await discard.click();
		await reads(dialog, "All votes cast so far are deleted");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(inputs("cancel")).toEqual([]);
		await discard.click();
		await confirm.click();
		await sees(screen, "That did not work. Try again.");
		answers["cancel"] = () => {
			now.answer = overview([], { canEdit: true });
			return { outcome: "done" };
		};
		await discard.click();
		await confirm.click();
		await sees(screen, "There are no votes here yet.");
	});

	it("can be left at the last question", async () => {
		const { screen, inputs } = await page(running({}));
		await button(screen, "Close the vote").click();
		const dialog = screen.getByRole("dialog");
		await reads(dialog, "1 of 3 votes cast.");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(inputs("close")).toEqual([]);
	});

	it("offers to write a result again that did not reach the protocol", async () => {
		const closed = (written: "failed" | "pending" | "written") =>
			overview(
				[
					{
						...BALLOT,
						state: "closed",
						written,
						result: { counts: { for: 1, against: 0, abstain: 0 } },
					},
				],
				{ canEdit: true },
			);
		const answers: Answers = {
			write: () => Promise.reject(new Error("being published")),
		};
		const { screen, now } = await page(closed("failed"), answers);
		await sees(screen, /could not be written into the protocol/);
		await expectNoAxeViolations(screen.container);
		now.answer = closed("pending");
		await button(screen, "Write it now").click();
		await sees(screen, "The result is being written into the protocol.");
		answers["write"] = () => ({ written: true });
		now.answer = closed("written");
		await button(screen, "Write it now").click();
		await expect
			.element(button(screen, "Write it now"))
			.not.toBeInTheDocument();
	});
});

describe("opening a vote", () => {
	const mayRun = overview([], { canEdit: true });

	it("offers the undecided motions, the ways to vote and who may vote", async () => {
		for (const language of ["en", "de"]) {
			locale = language;
			await forEachPointer(async () => {
				const { screen } = await page(mayRun);
				await expect.element(screen.getByRole("combobox")).toHaveValue("M-1");
				await expect
					.poll(() => screen.getByRole("radio").elements().length)
					.toBe(4);
				await screen.container.querySelector("summary")!.click();
				await sees(screen, /Cleo Curie/);
				await expectNoAxeViolations(screen.container);
				await screen.unmount();
			});
		}
	});

	it("starts with the motion of the link, and opens the vote", async () => {
		const { screen, inputs, now } = await page(
			mayRun,
			{
				open: () => {
					now.answer = overview([{ ...BALLOT, motionId: "M-2" }], {
						canEdit: true,
					});
					return {};
				},
			},
			{ motion: "M-2" },
		);
		const choice = screen.getByRole("combobox", { name: "Motion" });
		await expect.element(choice).toHaveValue("M-2");
		await choice.selectOptions("M-1");
		await choice.selectOptions("M-2");
		await reads(choice, /M-2: .*… \(has votes/);
		expect(choice.element().textContent).not.toContain("M-3");
		await screen.getByText("Voters (4 votes)").click();
		await sees(screen, "no account");
		await screen.getByRole("radio", { name: "On devices, in secret" }).click();
		await button(screen, "Open the vote").click();
		await expect
			.element(screen.getByRole("heading", { name: "Vote on M-2" }))
			.toBeVisible();
		expect(inputs("open")).toEqual([
			{ protocol: "p1", motion: "M-2", mode: "secret" },
		]);
		// Asked for again: another motion may be left.
		expect(inputs("prepare").length).toBeGreaterThan(1);
	});

	it("lists who may vote on the chosen motion", async () => {
		const [first, second] = PREPARED.motions;
		const { screen } = await page(mayRun, {
			prepare: () => ({
				...PREPARED,
				motions: [first, { ...second, voters: [] }],
			}),
		});
		await expect.element(button(screen, "Open the vote")).toBeVisible();
		expect(screen.container.textContent).not.toContain(
			"so you can only count in the room",
		);
		await screen.getByRole("combobox", { name: "Motion" }).selectOptions("M-2");
		await sees(screen, /so you can only count in the room/);
	});

	it("says why a vote cannot be opened", async () => {
		const answers: Answers = { open: () => ({ problem: "no-voters" }) };
		const { screen } = await page(mayRun, answers);
		await button(screen, "Open the vote").click();
		await sees(screen, /The attendance lists nobody who may vote right now/);
		answers["open"] = () => Promise.reject(new Error("offline"));
		await button(screen, "Open the vote").click();
		await sees(screen, "That did not work. Try again.");
		const texts = OPEN_PROBLEMS.map(problemText);
		expect(new Set(texts).size).toBe(OPEN_PROBLEMS.length);
	});

	it("says when nobody is recorded as present, or there is no motion", async () => {
		const nobody = await page(mayRun, {
			prepare: () => ({ ...PREPARED, voters: [] }),
		});
		await sees(nobody.screen, /so you can only count in the room/);
		await expectNoAxeViolations(nobody.screen.container);
		await nobody.screen.unmount();
		const nothing = await page(mayRun, {
			prepare: () => ({ ...PREPARED, motions: [] }),
		});
		await sees(nothing.screen, /There is no undecided motion/);
		await nothing.screen.unmount();
		const failed = await page(mayRun, {
			prepare: () => Promise.reject(new Error("offline")),
		});
		await sees(failed.screen, "That did not work. Try again.");
	});
});
