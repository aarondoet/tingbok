import { RSABSSA } from "@cloudflare/blindrsa-ts";
import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import { VoteBox } from "../../tests/helpers/ballots-client.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import {
	DRAFT_PROBLEMS,
	KIND_PROBLEMS,
	type ResolutionView,
} from "./actions.ts";
import client from "./client.ts";
import DraftPage from "./DraftPage.svelte";
import KindsSection from "./KindsSection.svelte";
import {
	draftProblem,
	kindProblem,
	resultText,
	uploadProblem,
} from "./labels.ts";
import ListPage from "./ListPage.svelte";
import RecordBlock from "./RecordBlock.svelte";
import ResolutionPage from "./ResolutionPage.svelte";
import VotePage from "./VotePage.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:circulation" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	vi.unstubAllGlobals();
	setContextProvider(() => undefined);
});

type Answers = Record<string, (input: never) => unknown>;
const forgetPapers = vi.fn();

/** Renders a component of the plugin. An action without an answer fails, as without a connection. */
async function show(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	component: Component<any>,
	props: Record<string, unknown>,
	answers: Answers = {},
) {
	const asked = vi.fn(async (action: string, input: unknown) => {
		if (!(action in answers)) throw new Error("offline");
		return await answers[action]!(input as never);
	});
	const runtime = {
		slots: () => [],
		access: () => ({
			get: (id: string) =>
				id === "tingbok:ballots" ? { VoteBox, forgetPapers } : undefined,
		}),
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
/** A required field has more in its label than its name. */
const field = (screen: Screen, name: string) =>
	screen.getByLabelText(name, { exact: false });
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
const answer = (screen: Screen, name: string) =>
	screen.getByRole("dialog").getByRole("button", { name, exact: true });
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

it("adds its pages, the kinds of a meeting type and the record in the minutes", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({
		ui: { route: add, navItem: add, slot: add, render: add },
		availability: (name: string) => name,
	} as never);
	expect(await loaded(added)).toEqual([
		["/", ListPage, { title: expect.any(Function) }],
		["/resolution", ResolutionPage, { title: expect.any(Function) }],
		["/edit", DraftPage, { title: expect.any(Function) }],
		["/vote", VotePage, { title: expect.any(Function), public: true }],
		[
			{
				label: expect.any(Function),
				href: "/x/tingbok/circulation",
				order: 45,
				when: "used",
			},
		],
		["type.form.section", KindsSection, { order: 60 }],
		["circulation", RecordBlock, { view: RecordBlock }],
	]);
});

it("has a text for every problem", () => {
	expect(new Set(KIND_PROBLEMS.map(kindProblem)).size).toBe(
		KIND_PROBLEMS.length,
	);
	expect(new Set(DRAFT_PROBLEMS.map(draftProblem)).size).toBe(
		DRAFT_PROBLEMS.length,
	);
	expect(
		(["gone", "too-many", "name", "size", "failed"] as const).map((problem) =>
			uploadProblem(problem, "a.pdf"),
		),
	).toEqual([
		"This draft does not exist any more, or its vote has started.",
		"a.pdf was not added: a resolution has at most 10 files.",
		"a.pdf was not added: the file has no usable name.",
		"a.pdf was not added: the file is empty or too large.",
		"a.pdf was not added: the upload failed.",
	]);
	expect(resultText("invalid")).toBe("Not valid");
});

describe("the list", () => {
	const ROW = {
		id: "R-7",
		title: "New laptop",
		typeName: "Board",
		state: "open",
		deadline: "2027-03-28T18:00",
		waiting: true,
	};
	const page = (output: object) =>
		show(ListPage, {
			data: { output: { resolutions: [], types: [], more: false, ...output } },
		});

	it("shows the resolutions with their state and deadline", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({
				resolutions: [ROW, { ...ROW, id: "R-6", waiting: false }],
				types: [{ id: "board", name: "Board" }],
				more: true,
			});
			await expect
				.element(screen.getByRole("link", { name: "R-7 New laptop" }))
				.toHaveAttribute("href", "/x/tingbok/circulation/resolution?id=R-7");
			await expect
				.element(screen.getByRole("link", { name: "New resolution: Board" }))
				.toHaveAttribute("href", "/x/tingbok/circulation/edit?type=board");
			expect(screen.getByText("Your vote is missing").elements()).toHaveLength(
				1,
			);
			await sees(screen, /Mar 28, 2027/);
			await sees(screen, "The list shows the newest 2 resolutions.");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
			const all = await page({ resolutions: [ROW] });
			await lacks(all.screen, /^The list shows/);
			await all.screen.unmount();
		});
	});

	it("says when there are none", async () => {
		const { screen } = await page({});
		await sees(
			screen,
			"There are no resolutions that you take part in or may read.",
		);
		await expectNoAxeViolations(screen.container);
	});
});

const BALLOT = {
	ballotId: "b1",
	personId: "P-1",
	mode: "named",
	status: "open",
	heads: 1,
	question: "New laptop",
};
const VIEW: ResolutionView = {
	id: "R-7",
	typeId: "board",
	typeName: "Board",
	kind: "Decision of the board",
	title: "New laptop",
	body: "We buy a laptop.",
	state: "open",
	deadline: "2027-03-28T18:00",
	timeZone: "Europe/Berlin",
	files: [],
	terms: {
		mode: "named",
		changeable: false,
		names: false,
		unanimous: false,
		participation: 0,
		category: "Simple majority",
	},
	turnout: { voted: 1, voters: 3 },
	comments: [],
	mayEdit: false,
	mayEnd: false,
};
const page = (view: ResolutionView | undefined, answers: Answers = {}) =>
	show(
		ResolutionPage,
		{ data: { params: { id: "R-7" }, output: { resolution: view } } },
		{ resolution: () => ({ resolution: view }), ...answers },
	);

describe("a resolution", () => {
	it("shows its text, files, terms and the way to vote", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({
				...VIEW,
				ballot: BALLOT,
				comment: "",
				files: [{ id: "f1", name: "offer.pdf", size: 2100 }],
				approves: { name: "January", slug: "bd-1" },
				terms: {
					...VIEW.terms!,
					names: true,
					changeable: true,
					participation: 50,
				},
			});
			await expect
				.element(screen.getByRole("heading", { name: "R-7 New laptop" }))
				.toBeVisible();
			await sees(screen, "We buy a laptop.");
			await expect
				.element(screen.getByRole("link", { name: "offer.pdf" }))
				.toHaveAttribute(
					"href",
					"/api/v1/plugins/tingbok/circulation/files/f1",
				);
			await sees(screen, "3 KB");
			await expect
				.element(screen.getByRole("link", { name: "January" }))
				.toHaveAttribute("href", "/protocols/bd-1");
			await sees(screen, /Vote by Sunday, March 28, 2027.*\(Europe\/Berlin\)/);
			await sees(screen, "Majority: Simple majority");
			await sees(screen, /^At least 50 %/);
			await sees(
				screen,
				"The vote is by name, and the minutes name who voted how.",
			);
			await lacks(screen, /^The vote is by name\. Only/);
			await sees(screen, "You can change your vote until the deadline.");
			await sees(screen, "1 of 3 have voted.");
			await expect.element(button(screen, "For")).toBeVisible();
			await lacks(screen, "Close the vote");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("takes a vote with the keyboard", async () => {
		const open = { ...VIEW, ballot: BALLOT, comment: "" };
		let view: ResolutionView = open;
		const { screen, inputs } = await show(
			ResolutionPage,
			{ data: { params: { id: "R-7" }, output: { resolution: open } } },
			{
				resolution: () => ({ resolution: view }),
				vote: () => ({ outcome: "counted" }),
				settle: () => {
					view = {
						...VIEW,
						state: "accepted",
						result: {
							closedAt: "2027-03-20T12:00",
							counts: { for: 3, against: 0, abstain: 0 },
							voters: 3,
							byLink: 0,
						},
					};
					return {};
				},
			},
		);
		(button(screen, "For").element() as HTMLElement).focus();
		await userEvent.keyboard("{Enter}");
		await expect.element(screen.getByRole("dialog")).toBeVisible();
		await answer(screen, "Cast this vote").click();
		await sees(screen, "3 for, 0 against, 0 abstained, of 3 who could vote");
		expect(inputs("vote")).toEqual([{ id: "R-7", option: "for" }]);
		expect(inputs("settle")).toEqual([{ id: "R-7" }]);
		// The papers of a secret vote are of no use any more.
		expect(forgetPapers).toHaveBeenCalledWith("b1");
		forgetPapers.mockClear();
	});

	it("keeps the papers while the vote runs, and collects them where it is secret", async () => {
		localStorage.clear();
		const { screen, inputs } = await page(
			{
				...VIEW,
				terms: { ...VIEW.terms!, mode: "secret", unanimous: true },
				ballot: { ...BALLOT, mode: "secret", status: "done" },
			},
			{ papers: () => ({ outcome: "already" }), settle: () => ({}) },
		);
		await sees(
			screen,
			"The vote is secret. Nobody can find out who voted how.",
		);
		await sees(screen, "Every vote has to be a yes.");
		expect(inputs("papers")).toEqual([]);
		// This device has no papers, and the voter collected them elsewhere.
		await expect
			.element(screen.getByRole("status").first())
			.toBeInTheDocument();
		expect(inputs("vote")).toEqual([]);
		await expectNoAxeViolations(screen.container);
	});

	it("collects the papers of a secret vote for whoever votes", async () => {
		const { publicKey } = await RSABSSA.SHA384.PSS.Deterministic().generateKey({
			modulusLength: 2048,
			publicExponent: Uint8Array.from([1, 0, 1]),
		});
		const spki = new Uint8Array(
			await crypto.subtle.exportKey("spki", publicKey),
		);
		const { screen, inputs } = await page(
			{
				...VIEW,
				ballot: {
					...BALLOT,
					mode: "secret",
					publicKey: spki.toBase64({
						alphabet: "base64url",
						omitPadding: true,
					}),
				},
			},
			{ papers: () => ({ outcome: "closed" }) },
		);
		await expect
			.poll(() => inputs("papers"))
			.toEqual([{ id: "R-7", blinded: [expect.any(String)] }]);
		await screen.unmount();
	});

	it("saves a comment, and says when it could not", async () => {
		const { screen, answers, inputs } = await page(
			{ ...VIEW, ballot: { ...BALLOT, status: "done" }, comment: "Before" },
			{ comment: () => ({ done: true }) },
		);
		const comment = field(screen, "Comment");
		await expect.element(comment).toHaveValue("Before");
		await comment.fill("Too much money");
		await button(screen, "Save comment").click();
		await sees(screen, "Your comment was saved.");
		expect(inputs("comment")).toEqual([{ id: "R-7", text: "Too much money" }]);
		answers["comment"] = () => ({ done: false });
		await button(screen, "Save comment").click();
		await sees(screen, "The comment was not saved. The vote may be over.");
		answers["comment"] = () => ({ done: true });
		await button(screen, "Save comment").click();
		await lacks(screen, "The comment was not saved. The vote may be over.");
		delete answers["comment"];
		await button(screen, "Save comment").click();
		await sees(screen, "The comment was not saved. The vote may be over.");
	});

	it("is prepared for a moment after its start", async () => {
		const { screen } = await page({
			...VIEW,
			kind: undefined,
			body: "",
			turnout: undefined,
		});
		await sees(
			screen,
			"The vote is being prepared. Load the page again in a moment.",
		);
	});

	it("shows the result, and to internal readers who voted how", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({
				...VIEW,
				state: "accepted",
				turnout: undefined,
				result: {
					closedAt: "2027-03-20T12:00",
					counts: { for: 2, against: 1, abstain: 0 },
					weights: { for: 4, against: 1, abstain: 0 },
					voters: 3,
					byLink: 1,
					motionId: "M-4",
				},
				voters: {
					for: ["Ada Adler", "Cleo Curie"],
					against: ["Ben Brandt"],
					abstain: [],
				},
				linkVoters: ["Cleo Curie"],
				comments: [{ name: "Ben Brandt", text: "Too much money" }],
			});
			await sees(screen, "2 for, 1 against, 0 abstained, of 3 who could vote");
			await sees(screen, "By weight: 4 for, 1 against, 0 abstained");
			await sees(screen, "1 vote came through a personal link.");
			await expect
				.element(screen.getByRole("link", { name: "Motion M-4" }))
				.toHaveAttribute("href", "/x/builtin/motions/M-4");
			await sees(screen, "For: Ada Adler, Cleo Curie");
			await sees(screen, "Against: Ben Brandt");
			await lacks(screen, /^Abstained:/);
			await sees(screen, "Voted through a personal link: Cleo Curie");
			await sees(screen, "Too much money");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("explains a result that is not valid, and one without votes", async () => {
		const over = (state: "invalid" | "withdrawn", result: object) =>
			page({
				...VIEW,
				state,
				turnout: undefined,
				linkVoters: [],
				result: { closedAt: "2027-03-20T12:00", byLink: 0, ...result },
			});
		const invalid = await over("invalid", { reason: "participation" });
		await sees(invalid.screen, "Too few people voted.");
		await invalid.screen.unmount();
		const withdrawn = await over("withdrawn", {});
		await sees(withdrawn.screen, "Withdrawn");
		await lacks(withdrawn.screen, /who could vote/);
	});

	it("is closed or withdrawn after a question", async () => {
		const { screen, answers, inputs } = await page(
			{ ...VIEW, mayEnd: true },
			{ close: () => ({ done: true }), withdraw: () => ({ done: false }) },
		);
		await button(screen, "Close the vote").click();
		await expect
			.element(screen.getByRole("dialog"))
			.toHaveAccessibleName("Close the vote on R-7?");
		await expectNoAxeViolations(screen.container);
		await answer(screen, "Cancel").click();
		expect(inputs("close")).toEqual([]);
		await button(screen, "Close the vote").click();
		await answer(screen, "Close the vote").click();
		await expect
			.poll(() => inputs("close"))
			.toEqual([{ typeId: "board", id: "R-7" }]);
		await expect.poll(() => inputs("resolution")).toHaveLength(1);
		await button(screen, "Withdraw").click();
		await sees(screen, /^The votes are deleted/);
		await answer(screen, "Withdraw").click();
		await sees(screen, /^That did not work\./);
		answers["withdraw"] = () => ({ done: true });
		await button(screen, "Withdraw").click();
		await answer(screen, "Withdraw").click();
		await lacks(screen, /^That did not work\./);
		delete answers["withdraw"];
		await button(screen, "Withdraw").click();
		await answer(screen, "Withdraw").click();
		await sees(screen, /^That did not work\./);
	});

	it("says when there is none", async () => {
		const { screen } = await page(undefined);
		await sees(
			screen,
			"This resolution does not exist, or you may not see it.",
		);
		await expect
			.element(screen.getByRole("link", { name: /resolutions/i }))
			.toHaveAttribute("href", "/x/tingbok/circulation");
		await expectNoAxeViolations(screen.container);
		// A page whose data did not come.
		const none = await show(ResolutionPage, { data: { params: {} } });
		await sees(none.screen, /^This resolution does not exist/);
	});
});

describe("the page of a personal link", () => {
	const linked = (view?: ResolutionView, answers: Answers = {}) =>
		show(
			VotePage,
			{ data: { params: { token: "t" }, output: { resolution: view } } },
			{ linked: () => ({ resolution: view }), ...answers },
		);

	it("takes a vote without signing in", async () => {
		const { screen, inputs } = await linked(
			{
				...VIEW,
				ballot: BALLOT,
				files: [{ id: "f1", name: "offer.pdf", size: 1 }],
			},
			{ vote: () => ({ outcome: "counted" }), settle: () => ({}) },
		);
		await expect
			.element(screen.getByRole("link", { name: "offer.pdf" }))
			.toHaveAttribute(
				"href",
				"/api/v1/plugins/tingbok/circulation/files/f1?token=t",
			);
		await button(screen, "Against").click();
		await answer(screen, "Cast this vote").click();
		await expect.poll(() => inputs("linked")).toEqual([{ token: "t" }]);
		expect(inputs("vote")).toEqual([{ token: "t", option: "against" }]);
		expect(forgetPapers).not.toHaveBeenCalled();
		await expectNoAxeViolations(screen.container);
	});

	it("says when the link does not work", async () => {
		const { screen } = await linked();
		await sees(
			screen,
			"This link does not work any more. Ask whoever sent it to you.",
		);
		await expectNoAxeViolations(screen.container);
	});
});

describe("a draft", () => {
	const DRAFT: ResolutionView = {
		...VIEW,
		state: "draft",
		terms: undefined,
		turnout: undefined,
		mayEdit: true,
	};

	it("tells who can vote, and starts after a question", async () => {
		await forEachPointer(async () => {
			const { screen, answers, inputs } = await page(DRAFT, {
				electorate: () => ({ voters: 3, unreachable: ["Dora Dorn"] }),
				start: () => ({ problem: "deadline" }),
			});
			await sees(screen, "3 people can vote.");
			await sees(screen, /no mail address: Dora Dorn$/);
			await expect
				.element(screen.getByRole("link", { name: "Edit the draft" }))
				.toHaveAttribute(
					"href",
					"/x/tingbok/circulation/edit?type=board&id=R-7",
				);
			await button(screen, "Start the vote").click();
			await expectNoAxeViolations(screen.container);
			await answer(screen, "Cancel").click();
			expect(inputs("start")).toEqual([]);
			await button(screen, "Start the vote").click();
			await answer(screen, "Start the vote").click();
			await expect
				.element(screen.getByRole("alert"))
				.toHaveTextContent("The deadline has to be a time in the future.");
			answers["start"] = () => ({});
			await button(screen, "Start the vote").click();
			await answer(screen, "Start the vote").click();
			await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
			expect(inputs("start")).toHaveLength(2);
			await screen.unmount();
		});
	});

	it("starts also when nobody could tell who votes", async () => {
		const { screen } = await page(DRAFT);
		await button(screen, "Start the vote").click();
		await lacks(screen, /can vote\.$/);
		await answer(screen, "Start the vote").click();
		await alerts(screen, /^That did not work\./);
	});

	it("takes files and lets go of them", async () => {
		const answers = [
			() => Response.json({ id: "f2" }),
			() => Response.json({ problem: "name" }),
			() => new Response(null, { status: 413 }),
			() => new Response(null, { status: 500 }),
		];
		const sent = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
			async () => answers.shift()!(),
		);
		vi.stubGlobal("fetch", sent);
		const {
			screen,
			answers: actions,
			inputs,
		} = await page(
			{
				...DRAFT,
				files: [{ id: "f1", name: "offer.pdf", size: 5 }],
			},
			{
				electorate: () => ({ voters: 3, unreachable: [] }),
				removeFile: () => ({ done: true }),
			},
		);
		const add = (...names: string[]) =>
			userEvent.upload(
				field(screen, "Add files"),
				names.map((name) => new File(["text"], name)),
			);
		const alert = screen.getByRole("alert");
		await add("a.pdf", "b.pdf");
		await expect
			.element(alert)
			.toHaveTextContent("b.pdf was not added: the file has no usable name.");
		expect(sent.mock.calls[0]![0]).toBe(
			"/api/v1/plugins/tingbok/circulation/types/board/resolutions/R-7/files",
		);
		expect((sent.mock.calls[0]![1].body as FormData).get("file")).toMatchObject(
			{ name: "a.pdf" },
		);
		await add("c.pdf");
		await alerts(screen, /empty or too large/);
		await add("d.pdf");
		await alerts(screen, /the upload failed/);
		await button(screen, "Remove offer.pdf").click();
		await expect.element(alert).not.toBeInTheDocument();
		expect(inputs("removeFile")).toEqual([
			{ typeId: "board", id: "R-7", file: "f1" },
		]);
		actions["removeFile"] = () => ({ done: false });
		await button(screen, "Remove offer.pdf").click();
		await alerts(screen, /^That did not work\./);
		await expectNoAxeViolations(screen.container);
		// Nothing chosen changes nothing.
		answers.push(() => Response.json({}));
		await add("e.pdf");
		await expect.element(alert).not.toBeInTheDocument();
	});

	it("is deleted after a question", async () => {
		const { screen, answers, inputs } = await page(DRAFT, {
			electorate: () => ({ voters: 1, unreachable: [] }),
			removeDraft: () => ({ done: false }),
		});
		const remove = async (how: string) => {
			await button(screen, "Delete the draft").click();
			await answer(screen, how).click();
		};
		await remove("Cancel");
		expect(inputs("removeDraft")).toEqual([]);
		await remove("Delete the draft");
		await alerts(screen, /^That did not work\./);
		answers["removeDraft"] = () => ({ done: true });
		answers["resolution"] = () => ({});
		await remove("Delete the draft");
		await sees(
			screen,
			"This resolution does not exist, or you may not see it.",
		);
	});
});

describe("the form of a draft", () => {
	const KINDS = [
		{ id: "k1", name: "Board decision", deadline: "2027-03-27T23:59" },
		{ id: "k2", name: "Quick decision", deadline: "2027-03-21T23:59" },
	];
	const FORM = {
		typeName: "Board",
		kinds: KINDS,
		timeZone: "Europe/Berlin",
		approvable: [],
	};
	const form = (
		answers: Answers,
		params: Record<string, string> = { type: "board" },
	) => show(DraftPage, { data: { params } }, answers);

	it("suggests a deadline and opens the saved draft", async () => {
		using links = linksFollowed();
		const { screen, answers, inputs } = await form({
			draft: () => FORM,
			saveDraft: () => ({ problem: "title" }),
		});
		await sees(screen, "Meeting type: Board");
		await expectNoAxeViolations(screen.container);
		await field(screen, "Kind of resolution").selectOptions("k2");
		await field(screen, "Title").fill("New laptop");
		await field(screen, "Text of the resolution").fill("We buy one.");
		await button(screen, "Save the draft").click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("Enter a title.");
		answers["saveDraft"] = () => ({ id: "R-8" });
		await button(screen, "Save the draft").click();
		await expect
			.poll(() => links.followed)
			.toEqual(["/x/tingbok/circulation/resolution?id=R-8"]);
		await sees(screen, "Saved as R-8");
		expect(inputs("saveDraft").at(-1)).toEqual({
			typeId: "board",
			kindId: "k2",
			title: "New laptop",
			body: "We buy one.",
			deadline: "2027-03-21T23:59",
		});
	});

	it("changes a stored draft and keeps the deadline somebody chose", async () => {
		await forEachPointer(async () => {
			using links = linksFollowed();
			const { screen, inputs } = await form(
				{
					draft: () => ({
						...FORM,
						approvable: [{ id: "p-1", name: "January" }],
						stored: {
							kindId: "k1",
							title: "New laptop",
							body: "We buy one.",
							deadline: "2027-04-02T18:00",
							approves: null,
						},
					}),
					saveDraft: () => ({ id: "R-7" }),
				},
				{ type: "board", id: "R-7" },
			);
			await expect.element(field(screen, "Title")).toHaveValue("New laptop");
			await field(screen, "Kind of resolution").selectOptions("k2");
			await field(screen, "Approves the minutes of").selectOptions("p-1");
			await expectNoAxeViolations(screen.container);
			await button(screen, "Save the draft").click();
			await expect.poll(() => links.followed).toHaveLength(1);
			expect(inputs("saveDraft")).toEqual([
				{
					typeId: "board",
					id: "R-7",
					kindId: "k2",
					title: "New laptop",
					body: "We buy one.",
					deadline: "2027-04-02T18:00",
					approves: "p-1",
				},
			]);
			await screen.unmount();
		});
	});

	it("needs a deadline and says when it could not save", async () => {
		const { screen, inputs } = await form({ draft: () => FORM });
		const day = screen.getByRole("textbox", { name: /^Day/ });
		const time = screen.getByRole("textbox", { name: /^Time/ });
		await day.fill("");
		await time.fill("");
		await userEvent.keyboard("{Tab}");
		await button(screen, "Save the draft").click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The deadline has to be a time in the future.");
		await time.fill("18:00");
		await userEvent.keyboard("{Tab}");
		await button(screen, "Save the draft").click();
		expect(inputs("saveDraft")).toEqual([]);
		await day.fill("03/30/2027");
		await userEvent.keyboard("{Tab}");
		await button(screen, "Save the draft").click();
		await alerts(screen, /^That did not work\./);
	});

	it("says when there is nothing to fill in", async () => {
		let give!: (value: unknown) => void;
		const waiting = await form(
			{ draft: () => new Promise((resolve) => (give = resolve)) },
			{ type: "board", id: "R-7" },
		);
		await expect.element(waiting.screen.getByRole("status")).toBeVisible();
		give(FORM);
		await sees(waiting.screen, /^This draft does not exist any more/);
		await waiting.screen.unmount();
		const failed = await form({}, {});
		await sees(failed.screen, "The form could not be loaded.");
		await failed.screen.unmount();
		const none = await form({ draft: () => ({ ...FORM, kinds: [] }) });
		await sees(none.screen, /^Board has no kinds of resolutions yet\./);
	});
});

describe("the kinds in the form of a meeting type", () => {
	const KIND = {
		id: "k1",
		name: "Board decision",
		groupId: "G-1",
		category: "simple",
		participation: 0,
		unanimous: false,
		mode: "named",
		changeable: false,
		links: false,
		names: false,
		days: 7,
		remindDays: 2,
		recordTypeId: "board",
		heading: "Resolutions",
	};
	const STORED = {
		kinds: [KIND],
		groups: [
			{ id: "G-1", name: "Board" },
			{ id: "G-2", name: "Members" },
		],
		categories: [
			{ id: "simple", name: "Simple majority", weighted: false },
			{ id: "two", name: "Two thirds", weighted: false },
		],
		types: [
			{ id: "board", name: "Board" },
			{ id: "club", name: "Club" },
		],
	};
	async function section(answers: Answers) {
		let save: (() => Promise<boolean>) | undefined;
		const shown = await show(
			KindsSection,
			{
				typeId: "board",
				registerSave: (fn: () => Promise<boolean>) => {
					save = fn;
					return () => (save = undefined);
				},
			},
			answers,
		);
		return { ...shown, save: () => save!() };
	}

	it("adds a kind with the keyboard", async () => {
		await forEachPointer(async () => {
			const { screen, inputs } = await section({
				kinds: () => STORED,
				saveKind: () => ({}),
			});
			const add = button(screen, "Add a kind of resolution");
			await expect.element(add).toBeVisible();
			(add.element() as HTMLElement).focus();
			await userEvent.keyboard("{Enter}");
			const name = screen.getByRole("textbox", { name: /^Name/ });
			await expect.element(name).toHaveFocus();
			await expect.element(name).toHaveValue("Resolution by circulation");
			await expectNoAxeViolations(screen.container);
			await name.fill("Quick decision");
			await field(screen, "Who votes").selectOptions("G-2");
			await field(screen, "Majority").selectOptions("two");
			await field(screen, "Every vote has to be a yes").click();
			await field(screen, "Minimum participation in percent").fill("80");
			await field(screen, "People can change their vote").click();
			await field(screen, "The minutes name who voted how").click();
			await field(screen, "They get a personal link").click();
			await field(screen, "Suggested length of a vote in days").fill("3");
			await field(screen, "Reminder, in days before the deadline").fill("1");
			await field(screen, "Recorded in the next protocol of").selectOptions(
				"club",
			);
			await field(screen, "Agenda item of the record").fill("Votes");
			await button(screen, "Save this kind").click();
			await sees(screen, "The kind of resolution was saved.");
			await expect.element(add).toHaveFocus();
			expect(inputs("saveKind")).toEqual([
				{
					typeId: "board",
					name: "Quick decision",
					groupId: "G-2",
					category: "two",
					participation: 80,
					unanimous: true,
					mode: "named",
					changeable: true,
					links: true,
					names: true,
					days: 3,
					remindDays: 1,
					recordTypeId: "club",
					heading: "Votes",
				},
			]);
			await screen.unmount();
		});
	});

	it("changes a kind, also together with the meeting type", async () => {
		const { screen, answers, inputs, save } = await section({
			kinds: () => STORED,
			saveKind: () => ({ problem: "group" }),
		});
		await expect.element(button(screen, "Edit Board decision")).toBeVisible();
		// Without an open form there is nothing to save.
		expect(await save()).toBe(true);
		await button(screen, "Edit Board decision").click();
		// The form around it refuses every field that has a name.
		expect(screen.container.querySelector("[name]")).toBeNull();
		const mode = field(screen, "How people vote");
		await mode.selectOptions("secret");
		await lacks(screen, "The minutes name who voted how");
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"This people group does not exist any more. Choose another one.",
			);
		delete answers["saveKind"];
		await button(screen, "Save this kind").click();
		await alerts(screen, /^The kind of resolution was not saved\./);
		await button(screen, "Cancel").click();
		await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
		await button(screen, "Edit Board decision").click();
		answers["saveKind"] = () => ({});
		expect(await save()).toBe(true);
		expect(inputs("saveKind").at(-1)).toMatchObject({
			id: "k1",
			typeId: "board",
			mode: "named",
		});
	});

	it("removes a kind after a question", async () => {
		const { screen, answers, inputs } = await section({
			kinds: () => STORED,
			removeKind: () => ({ done: true }),
		});
		const remove = async (how: string) => {
			await button(screen, "Remove Board decision").click();
			await answer(screen, how).click();
		};
		await remove("Cancel");
		expect(inputs("removeKind")).toEqual([]);
		await remove("Remove");
		await sees(screen, "The kind of resolution was removed.");
		await expect
			.element(button(screen, "Add a kind of resolution"))
			.toHaveFocus();
		answers["removeKind"] = () => ({ done: false });
		await remove("Remove");
		await lacks(screen, "The kind of resolution was removed.");
		delete answers["removeKind"];
		await remove("Remove");
		await alerts(screen, /^The kind of resolution was not saved\./);
		expect(inputs("removeKind")).toHaveLength(3);
	});

	it("waits for the kinds, and says what is missing", async () => {
		let give!: (value: unknown) => void;
		const waiting = await section({
			kinds: () => new Promise((resolve) => (give = resolve)),
		});
		await expect.element(waiting.screen.getByRole("status")).toBeVisible();
		give({ ...STORED, kinds: [], groups: [] });
		await sees(waiting.screen, /^Add a people group and a vote category first/);
		await expectNoAxeViolations(waiting.screen.container);
		await waiting.screen.unmount();
		const failed = await section({});
		await sees(failed.screen, "The kinds of resolutions could not be loaded.");
	});
});

describe("the record in the minutes", () => {
	it("says what was decided, with the text of the resolution", async () => {
		const { screen } = await show(RecordBlock, {
			attributes: {
				resolution: "R-7",
				title: "New laptop",
				date: "2027-03-20",
				result: "accepted",
				votes: "2/1/0",
				weightedVotes: "4/1/0",
				byLink: 1,
				motion: "M-4",
				voters: { for: ["Ada Adler"], against: ["Ben Brandt"], abstain: [] },
			},
			body: "We buy a laptop.\n",
		});
		await sees(screen, "R-7 New laptop");
		await sees(screen, "Accepted on March 20, 2027");
		await sees(screen, "2 for, 1 against, 0 abstained");
		await sees(screen, "By weight: 4 for, 1 against, 0 abstained");
		await sees(screen, "1 vote came through a personal link.");
		await sees(screen, "For: Ada Adler");
		await sees(screen, "Motion M-4");
		await sees(screen, "We buy a laptop.");
		await expectNoAxeViolations(screen.container);
	});

	it("shows what there is of an incomplete one", async () => {
		const short = await show(RecordBlock, {
			attributes: { resolution: "R-7" },
		});
		await sees(short.screen, "R-7");
		await short.screen.unmount();
		const wrong = await show(RecordBlock, { attributes: {}, body: "" });
		await sees(wrong.screen, "This record is not complete.");
		await expectNoAxeViolations(wrong.screen.container);
	});
});
