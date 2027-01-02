import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import { toneWav } from "../../tests/helpers/tone.ts";
import AiText from "./AiText.svelte";
import CheckButton from "./CheckButton.svelte";
import client from "./client.ts";
import NoticeWidget from "./NoticeWidget.svelte";
import Panel from "./Panel.svelte";
import Recordings from "./Recordings.svelte";
import ServicesAdmin from "./ServicesAdmin.svelte";
import TypeSettings from "./TypeSettings.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:ai-assist" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	setContextProvider(() => undefined);
});

type Answers = Record<string, (input: never) => unknown>;
type Listener = { changed(): void; connected(connected: boolean): void };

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
	const topics: { params: unknown; listener: Listener }[] = [];
	const runtime = {
		slots: () => [],
		callAction: (_plugin: string, action: string, input: unknown) =>
			asked(action, input),
		live: {
			follow: (_topic: string, params: unknown, listener: Listener) => {
				topics.push({ params, listener });
				return () => {};
			},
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
	const inputsOf = (action: string) =>
		asked.mock.calls.flatMap(([name, input]) =>
			name === action ? [input] : [],
		);
	return { screen, asked, answers, topics, inputsOf };
}
type Screen = Awaited<ReturnType<typeof show>>["screen"];

const button = (screen: Screen, name: string | RegExp) =>
	screen.getByRole("button", { name, exact: true });
const field = (screen: Screen, name: string) =>
	screen.getByLabelText(name, { exact: true });
const sees = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text).first()).toBeVisible();
const lacks = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text)).not.toBeInTheDocument();
/** Answers the question of a dialog. */
const answer = (screen: Screen, name: string) =>
	screen.getByRole("dialog").getByRole("button", { name, exact: true });

it("adds everything it shows", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({
		ui: { render: add, slot: add, settingsPanel: add, settingWidget: add },
	} as never);
	expect(await loaded(added)).toEqual([
		["ai-text", AiText, { view: AiText }],
		["block.actions:ai-text", CheckButton],
		["admin", ServicesAdmin],
		["tingbok:ai-assist/notice", NoticeWidget],
		["protocol.sidebar", Panel, { order: 60 }],
		["type.form.section", TypeSettings, { order: 80 }],
	]);
});

// -- The text in the protocol --------------------------------------------------------------------------------

describe("a text that nobody has checked", () => {
	it("says so, and shows what stands there", async () => {
		const { screen } = await show(AiText, {
			body: "Costs 3 \\* 5 euros.\n\n- chairs",
		});
		await expect
			.element(
				screen.getByRole("region", { name: "Written by AI, not checked yet" }),
			)
			.toBeVisible();
		await sees(screen, /Costs 3 \* 5 euros\./);
		await expectNoAxeViolations(screen.container);
		await show(AiText, {});
	});

	it("becomes normal text when somebody has read it", async () => {
		let isThere = true;
		const { screen, answers, inputsOf } = await show(
			CheckButton,
			{ protocolId: "p1", attributes: { ref: "r1" } },
			{ check: () => ({ checked: isThere }) },
		);
		await button(screen, "Checked").click();
		await vi.waitFor(() =>
			expect(inputsOf("check")).toEqual([{ protocolId: "p1", ref: "r1" }]),
		);
		await lacks(screen, /was not changed/);
		await expectNoAxeViolations(screen.container);
		isThere = false;
		await button(screen, "Checked").click();
		await sees(screen, /was not changed/);
		delete answers["check"];
		await button(screen, "Checked").click();
		await sees(screen, /was not changed/);
	});

	it("is checked by hand when its number is gone", async () => {
		const { screen } = await show(CheckButton, {
			...{ protocolId: "p1", attributes: {} },
		});
		await sees(screen, /delete the lines around it/);
		await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
	});
});

// -- The administration --------------------------------------------------------------------------------------

it("takes the notice in several lines", async () => {
	const onchange = vi.fn();
	const { screen } = await show(NoticeWidget, {
		...{ value: "Old", label: "Notice", hint: "People read it.", onchange },
	});
	await field(screen, "Notice").fill("One\nTwo");
	expect(onchange).toHaveBeenLastCalledWith("One\nTwo");
	await expectNoAxeViolations(screen.container);
});

describe("the administration", () => {
	const LOCAL = {
		...{ id: "s1", name: "Local", address: "http://ollama:11434/v1/" },
		...{ hasSecret: false, textModel: "llama", speechModel: "" },
		allowsInternal: true,
	};
	const OUTSIDE = {
		...{ id: "s2", name: "Outside", address: "https://ai.example.org/v1/" },
		...{ hasSecret: true, textModel: "", speechModel: "whisper" },
		allowsInternal: false,
	};

	it("lists the services", async () => {
		await forEachPointer(async () => {
			const { screen } = await show(
				ServicesAdmin,
				{},
				{ services: () => [LOCAL, OUTSIDE] },
			);
			await expect
				.element(screen.getByRole("row", { name: /Local llama None Yes/ }))
				.toBeVisible();
			await expect
				.element(screen.getByRole("row", { name: /Outside None whisper No/ }))
				.toBeVisible();
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("says when nothing is there or nothing can be read", async () => {
		const empty = await show(ServicesAdmin, {}, { services: () => [] });
		await sees(empty.screen, "There is no service yet.");
		await empty.screen.unmount();
		const broken = await show(ServicesAdmin, {});
		await sees(broken.screen, /could not be loaded/);
	});

	it("adds a service", async () => {
		const services: unknown[] = [];
		const problems = ["name", "address", "secret", "model", "too-many"];
		const { screen, answers, inputsOf } = await show(
			ServicesAdmin,
			{},
			{
				services: () => [...services],
				saveService: () => {
					const problem = problems.shift();
					if (problem !== undefined) return { problem };
					services.push(LOCAL);
					return {};
				},
			},
		);
		await button(screen, "Add a service").click();
		await expect.element(field(screen, "Name")).toHaveFocus();
		await expectNoAxeViolations(screen.container);
		const save = () => button(screen, "Save").click();
		for (const text of [
			"Enter a name.",
			/Enter an address that starts/,
			/Enter the key for the new address/,
			"Enter at least one model.",
			/cannot be more services/,
		]) {
			await save();
			await sees(screen, text);
		}
		await field(screen, "Name").fill("Local");
		await field(screen, "Address").fill("http://ollama:11434/v1/");
		await field(screen, "API key").fill("key");
		await field(screen, "Model for texts").fill("llama");
		await field(screen, "Model for recordings").fill("whisper");
		await field(screen, "This service may get internal content").click();
		await save();
		await sees(screen, "The service was saved.");
		expect(inputsOf("saveService").at(-1)).toEqual({
			...{ name: "Local", address: "http://ollama:11434/v1/", secret: "key" },
			...{ dropSecret: false, textModel: "llama", speechModel: "whisper" },
			allowsInternal: true,
		});
		await expect.element(button(screen, "Add a service")).toHaveFocus();

		delete answers["saveService"];
		await button(screen, "Add a service").click();
		await save();
		await sees(screen, "The service was not saved. Try again.");
		await button(screen, "Cancel").click();
		await expect.element(button(screen, "Add a service")).toHaveFocus();
	});

	it("changes a service, whose key belongs to its address", async () => {
		const { screen, inputsOf } = await show(
			ServicesAdmin,
			{},
			{ services: () => [OUTSIDE], saveService: () => ({}) },
		);
		await button(screen, "Edit “Outside”").click();
		await sees(screen, "Change “Outside”");
		await sees(screen, "Leave it empty to keep the stored one.");
		await field(screen, "Address").fill("https://new.example.org/");
		await sees(screen, /counts as a new service/);
		await lacks(screen, "Leave it empty to keep the stored one.");
		await field(screen, "Delete the stored key").click();
		await button(screen, "Save").click();
		await sees(screen, "The service was saved.");
		expect(inputsOf("saveService")).toEqual([
			expect.objectContaining({ id: "s2", dropSecret: true, secret: "" }),
		]);
	});

	it("tests a service", async () => {
		let problem: string | undefined = undefined;
		const { screen } = await show(
			ServicesAdmin,
			{},
			{
				services: () => [LOCAL],
				testService: async () => ({ ...(problem ? { problem } : {}) }),
			},
		);
		await button(screen, "Test “Local”").click();
		await sees(screen, "“Local” answers with every model.");
		problem = "status-401";
		await button(screen, "Test “Local”").click();
		await sees(screen, "“Local” does not work: The service refused the key.");
	});

	it("removes a service after a question", async () => {
		let services = [LOCAL, OUTSIDE];
		const { screen, inputsOf } = await show(
			ServicesAdmin,
			{},
			{
				services: () => services,
				removeService: ({ id }: { id: string }) => {
					const removed = services.some((entry) => entry.id === id);
					services = services.filter((entry) => entry.id !== id);
					return { removed };
				},
			},
		);
		await button(screen, "Remove “Local”").click();
		await expectNoAxeViolations(screen.container);
		await answer(screen, "Cancel").click();
		expect(inputsOf("removeService")).toEqual([]);

		// The form of another service stays open, with the keyboard in it.
		await button(screen, "Edit “Outside”").click();
		await button(screen, "Remove “Local”").click();
		await answer(screen, "Remove service").click();
		await sees(screen, "The service was removed.");
		await expect.element(field(screen, "Name")).toHaveFocus();

		// Its own form closes.
		await button(screen, "Remove “Outside”").click();
		services = [];
		await answer(screen, "Remove service").click();
		await sees(screen, "That did not work. Try again.");
		await expect.element(button(screen, "Add a service")).toHaveFocus();
	});

	it("says when something does not work", async () => {
		const { screen } = await show(
			ServicesAdmin,
			{},
			{ services: () => [LOCAL] },
		);
		await button(screen, "Test “Local”").click();
		await sees(screen, "That did not work. Try again.");
	});
});

// -- The meeting type ----------------------------------------------------------------------------------------

describe("the section of a meeting type", () => {
	const entry = (id: string, name: string, more = {}) => ({
		...{ id, name, writes: true, hears: true, allowsInternal: true },
		...more,
	});
	const STORED = {
		hasNotice: true,
		services: [
			entry("s1", "Local"),
			entry("s2", "Outside", { hears: false, allowsInternal: false }),
			entry("s3", "Listener", { writes: false }),
		],
		...{ textService: "", textInternal: false, speechService: "" },
		instructions: "",
	};
	async function section(stored: object = STORED, answers: Answers = {}) {
		let save: (() => Promise<boolean>) | undefined;
		const shown = await show(
			TypeSettings,
			{
				typeId: "board",
				registerSave: (given: typeof save) => {
					save = given;
					return () => (save = undefined);
				},
			},
			{
				typeSettings: () => stored,
				saveTypeSettings: () => ({ saved: true }),
				...answers,
			},
		);
		return { ...shown, save: () => save!(), isRegistered: () => !!save };
	}
	const optionsOf = (screen: Screen, name: string) =>
		[...(field(screen, name).element() as HTMLSelectElement).options].map(
			({ text }) => text,
		);

	it("is off until somebody chooses, and offers what each service can do", async () => {
		await forEachPointer(async () => {
			const { screen, save, inputsOf } = await section();
			await sees(screen, /Everything is off/);
			expect(optionsOf(screen, "Service for suggested texts")).toEqual([
				...["Off", "Local", "Outside"],
			]);
			expect(optionsOf(screen, "Service for recordings")).toEqual([
				...["Off", "Local", "Listener"],
			]);
			await expect
				.element(screen.getByLabelText("Wishes for the texts"))
				.not.toBeInTheDocument();
			await expectNoAxeViolations(screen.container);
			expect(await save()).toBe(true);
			expect(inputsOf("saveTypeSettings")).toEqual([
				{
					...{ typeId: "board", textService: "", textInternal: false },
					...{ speechService: "", instructions: "" },
				},
			]);
			await screen.unmount();
		});
	});

	it("allows internal content for one service, and not for the next one chosen", async () => {
		const { screen, save, inputsOf } = await section();
		const service = field(screen, "Service for suggested texts");
		await userEvent.selectOptions(service, "Local");
		await field(screen, "This service may also get internal content").click();
		await field(screen, "Wishes for the texts").fill("Only results.");
		await userEvent.selectOptions(
			field(screen, "Service for recordings"),
			"Listener",
		);
		await sees(screen, /“Listener” gets everything that is said/);
		await expectNoAxeViolations(screen.container);
		await save();
		await sees(screen, "The settings of the AI assistant were saved.");
		expect(inputsOf("saveTypeSettings").at(-1)).toEqual({
			...{ typeId: "board", textService: "s1", textInternal: true },
			...{ speechService: "s3", instructions: "Only results." },
		});

		await userEvent.selectOptions(service, "Outside");
		await sees(screen, /allow “Outside” only for public content/);
		await save();
		expect(inputsOf("saveTypeSettings").at(-1)).toMatchObject({
			...{ textService: "s2", textInternal: false },
		});
		await userEvent.selectOptions(service, "Local");
		await expect
			.element(field(screen, "This service may also get internal content"))
			.not.toBeChecked();
	});

	it("says when it was not saved", async () => {
		const { screen, save, answers } = await section(STORED, {
			saveTypeSettings: () => ({ saved: false }),
		});
		await sees(screen, /Everything is off/);
		expect(await save()).toBe(false);
		await sees(screen, /a service no longer exists or was changed/);
		delete answers["saveTypeSettings"];
		expect(await save()).toBe(false);
		await sees(screen, /were not saved\. Try again/);
	});

	it("changes nothing while it is not ready", async () => {
		for (const stored of [
			{ ...STORED, hasNotice: false },
			{ ...STORED, services: [] },
		]) {
			const { screen, isRegistered } = await section(stored);
			await sees(screen, /is not ready yet/);
			expect(isRegistered()).toBe(stored.hasNotice);
			await screen.unmount();
		}
		const { screen, isRegistered } = await section(STORED, {
			typeSettings: () => {
				throw new Error("offline");
			},
		});
		await sees(screen, /could not be loaded/);
		expect(isRegistered()).toBe(false);
	});
});

// -- The panel -----------------------------------------------------------------------------------------------

const NOTICE = { text: "Recordings go to our own machine.", hash: "h1" };
const RECORDING = {
	...{ id: "r1", name: "meeting.mp3", missing: [], parts: 2, heard: 2 },
};
const said = (place: number, text: string) => ({
	...{ id: `r1/0/${place}`, recordingId: "r1", at: place * 60, text },
});
const item = (title: string, more: object = {}) => ({
	...{ anchor: title.toLowerCase(), title, internal: false },
	...more,
});
const VIEW = {
	...{ writes: true, writesInternal: true, hears: true, notice: NOTICE },
	...{ recordings: [], passages: [], items: [item("Budget")] },
};
const panel = (view: object, answers: Answers = {}, props = {}) => {
	const now = { view: { ...VIEW, ...view } };
	return show(
		Panel,
		{ protocolId: "p1", canEdit: true, ...props },
		{ panel: () => now.view, ...answers },
	).then((shown) => ({ ...shown, now }));
};

describe("the panel", () => {
	it("shows nothing to readers and where nothing is allowed", async () => {
		const reader = await panel({}, {}, { canEdit: false });
		expect(reader.asked).not.toHaveBeenCalled();
		expect(reader.topics).toEqual([]);
		await reader.screen.unmount();
		const off = await panel({ writes: false, hears: false });
		await vi.waitFor(() => expect(off.inputsOf("panel")).toHaveLength(1));
		await lacks(off.screen, "AI assistant");
		// What is there stays visible, so that somebody can delete it.
		off.now.view = {
			...off.now.view,
			recordings: [RECORDING],
		} as never;
		off.topics[0]!.listener.changed();
		await sees(off.screen, "meeting.mp3");
		await expect
			.element(off.screen.getByLabelText("Recording of the meeting"))
			.not.toBeInTheDocument();
	});

	it("says when it cannot be loaded, and keeps what it shows", async () => {
		const broken = await show(Panel, { protocolId: "p1", canEdit: true });
		await sees(broken.screen, /could not be loaded/);
		await broken.screen.unmount();
		const { screen, answers, topics, inputsOf } = await panel({});
		await sees(screen, "Budget");
		delete answers["panel"];
		topics[0]!.listener.changed();
		await vi.waitFor(() => expect(inputsOf("panel")).toHaveLength(2), 5000);
		await sees(screen, "Budget");
	});

	it("shows the transcript by agenda item, and lets the starts be moved", async () => {
		await forEachPointer(async () => {
			const long = `Now to the budget. ${"More words. ".repeat(20)}`;
			const { screen, now, inputsOf, answers } = await panel(
				{
					recordings: [RECORDING],
					passages: [said(0, "Good evening."), said(1, long), said(62, "End.")],
					items: [
						item("Budget"),
						item("Staff", { internal: true }),
						item("", { anchor: "internal-1", internal: true }),
					],
				},
				{ setStart: () => ({ saved: true }) },
			);
			await screen.getByText("Transcript", { exact: true }).click();
			await sees(screen, "Good evening.");
			await sees(screen, "1:02:00");
			await sees(screen, "Agenda item without a title");
			await expectNoAxeViolations(screen.container);

			const begins = field(screen, "Begins in the transcript at: Budget");
			now.view = {
				...now.view,
				items: [item("Budget", { start: "r1/0/1" })],
			} as never;
			await userEvent.selectOptions(begins, "r1/0/1");
			expect(inputsOf("setStart")).toEqual([
				{ protocolId: "p1", anchor: "budget", passage: "r1/0/1" },
			]);
			await sees(screen, "Transcript before the first agenda item");
			await screen.getByText("What was said").click();
			await sees(screen, long.trim());

			answers["setStart"] = () => ({ saved: false });
			await userEvent.selectOptions(begins, "");
			expect(inputsOf("setStart").at(-1)).toMatchObject({ passage: null });
			await sees(screen, /was changed in the meantime/);
			await screen.unmount();
		});
	});

	const SUGGESTED = {
		...{ id: "g1", source: "notes", state: "ready", text: "3 \\* 5 chairs." },
	};

	it("asks for a text once the notice was read", async () => {
		let hasRead = false;
		const { screen, now, inputsOf } = await panel(
			{},
			{
				suggest: () => (hasRead ? {} : { problem: "notice" }),
				confirmNotice: () => {
					hasRead = true;
					return {};
				},
			},
		);
		const suggest = button(screen, "Suggest a text: Budget");
		await suggest.click();
		await expect
			.element(screen.getByRole("dialog").getByText(NOTICE.text))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		await answer(screen, "Cancel").click();
		await expect.element(suggest).toHaveFocus();
		expect(inputsOf("confirmNotice")).toEqual([]);

		await suggest.click();
		now.view = {
			...now.view,
			items: [
				item("Budget", { suggestion: { ...SUGGESTED, state: "writing" } }),
			],
		} as never;
		await answer(screen, "I have read this").click();
		await sees(screen, /The AI is writing a text/);
		expect(inputsOf("confirmNotice")).toEqual([
			{ protocolId: "p1", notice: "h1" },
		]);
		expect(inputsOf("suggest")).toHaveLength(3);
		await expect.element(button(screen, "Discard: Budget")).toHaveFocus();
	});

	it("says why there is no text", async () => {
		let answers = [{ problem: "empty" }];
		const { screen } = await panel(
			{},
			{ suggest: () => answers.shift(), confirmNotice: () => ({}) },
		);
		const suggest = button(screen, "Suggest a text: Budget");
		await suggest.click();
		await sees(screen, /There is nothing to write a text from/);
		answers = [{ problem: "notice" }, { problem: "limit" }];
		await suggest.click();
		await answer(screen, "I have read this").click();
		await sees(screen, /You have asked for a lot/);
		answers = [];
		await suggest.click();
		await sees(screen, "That did not work. Try again.");
	});

	it("asks nothing more of somebody who has read the notice", async () => {
		const { screen, asked } = await panel(
			{ hears: false },
			{ suggest: () => ({}) },
		);
		await button(screen, "Suggest a text: Budget").click();
		await vi.waitFor(() =>
			expect(asked.mock.calls.map(([action]) => action)).toEqual([
				...["panel", "suggest", "panel"],
			]),
		);
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("offers a text only for what the meeting type allows", async () => {
		const { screen } = await panel({
			writesInternal: false,
			items: [item("Budget"), item("Staff", { internal: true })],
		});
		await expect
			.element(button(screen, "Suggest a text: Budget"))
			.toBeVisible();
		await expect
			.element(button(screen, "Suggest a text: Staff"))
			.not.toBeInTheDocument();
	});

	it("puts a text into the protocol or discards it", async () => {
		await forEachPointer(async () => {
			let problem: string | undefined = "gone";
			const { screen, now, inputsOf } = await panel(
				{ items: [item("Budget", { suggestion: SUGGESTED })] },
				{
					accept: () => ({ ...(problem ? { problem } : {}) }),
					discard: () => ({ discarded: true }),
				},
			);
			await sees(screen, "Suggestion of the AI, from the notes");
			await sees(screen, "3 * 5 chairs.");
			await expectNoAxeViolations(screen.container);
			const accept = button(screen, "Put into the protocol: Budget");
			await accept.click();
			await sees(screen, /Somebody else has already/);
			problem = "item";
			await accept.click();
			await sees(screen, /The agenda item was changed/);
			await button(screen, "Discard: Budget").click();
			await vi.waitFor(() =>
				expect(inputsOf("discard")).toEqual([{ protocolId: "p1", id: "g1" }]),
			);
			problem = undefined;
			now.view = { ...now.view, items: [item("Budget")] } as never;
			await accept.click();
			await sees(screen, "The text is in the protocol. Check it there.");
			await expect
				.element(button(screen, "Suggest a text: Budget"))
				.toHaveFocus();
			await screen.unmount();
		});
	});

	it("tries again what failed", async () => {
		const { screen, inputsOf } = await panel(
			{
				items: [
					item("Budget", {
						suggestion: {
							...{ ...SUGGESTED, state: "failed", text: "" },
							lastError: "status-402",
						},
					}),
				],
			},
			{ retry: () => ({ queued: 1 }) },
		);
		await sees(screen, /There is no text: The account at the service has no/);
		await expectNoAxeViolations(screen.container);
		await button(screen, "Try again: Budget").click();
		await vi.waitFor(() =>
			expect(inputsOf("retry")).toEqual([{ protocolId: "p1", id: "g1" }]),
		);
	});

	it("loads again when something happened to a recording", async () => {
		const { screen, inputsOf } = await panel(
			{ recordings: [{ ...RECORDING, heard: 1, failed: "gone" }] },
			{ retry: () => ({ queued: 1 }) },
		);
		await button(screen, "Try again: “meeting.mp3”").click();
		await vi.waitFor(() => expect(inputsOf("panel")).toHaveLength(2));
	});

	it("shows the notice before a recording is uploaded", async () => {
		const { screen } = await panel({});
		await userEvent.upload(
			field(screen, "Recording of the meeting"),
			new File(["audio"], "meeting.mp3"),
		);
		await sees(screen, NOTICE.text);
	});

	it("does not look for a button when its item is gone", async () => {
		const { screen, now } = await panel(
			{ items: [item("Budget", { suggestion: SUGGESTED })] },
			{ discard: () => ({ discarded: true }) },
		);
		await sees(screen, "3 * 5 chairs.");
		now.view = {
			...VIEW,
			...{ writes: false, hears: false, items: [] },
		} as never;
		await button(screen, "Discard: Budget").click();
		await lacks(screen, "AI assistant");
	});

	it("asks from time to time while something is on its way and nobody tells it", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		onTestFinished(() => void vi.useRealTimers());
		const { screen, topics, inputsOf, now } = await panel({
			recordings: [{ ...RECORDING, heard: 1 }],
		});
		await sees(screen, "1 of 2 parts are transcribed.");
		expect(topics[0]!.params).toEqual({ protocolId: "p1" });
		await vi.advanceTimersByTimeAsync(10_000);
		await vi.waitFor(() => expect(inputsOf("panel")).toHaveLength(2));
		topics[0]!.listener.connected(true);
		await new Promise((resolve) => setTimeout(resolve, 20));
		await vi.advanceTimersByTimeAsync(30_000);
		expect(inputsOf("panel")).toHaveLength(2);
		now.view = { ...now.view, recordings: [RECORDING] } as never;
		topics[0]!.listener.changed();
		await sees(screen, "Transcribed. The recording was deleted.");
	});
});

// -- The recordings ------------------------------------------------------------------------------------------

describe("the recordings", () => {
	const splitter = (seconds = 60) => {
		const close = vi.fn();
		const part = async (number: number) => ({
			bytes: new Uint8Array([number]),
			type: "audio/ogg" as const,
		});
		return { seconds, close, part };
	};
	const FILE = new File(["audio"], "meeting.mp3", { type: "audio/mpeg" });

	async function recordings(props: object = {}, answers: Answers = {}) {
		const opened = splitter();
		const onchange = vi.fn(async () => {});
		const fetched = vi
			.spyOn(window, "fetch")
			.mockImplementation(async () => new Response(null, { status: 204 }));
		fetched.mockClear();
		onTestFinished(() => fetched.mockRestore());
		const shown = await show(
			Recordings,
			{
				...{ protocolId: "p1", recordings: [], canUpload: true },
				...{ notice: NOTICE, onchange },
				load: async () => ({ openRecording: async () => opened }),
				wait: async () => {},
				...props,
			},
			{
				startRecording: () => ({ id: "r1", missing: [0, 1] }),
				finishPart: () => ({ finished: true }),
				...answers,
			},
		);
		return { ...shown, opened, onchange, fetched };
	}
	const agreed = (screen: Screen) =>
		screen.getByRole("checkbox", { name: /^Everybody who was present/ });
	async function choose(screen: Screen) {
		await userEvent.upload(field(screen, "Recording of the meeting"), FILE);
		await agreed(screen).click();
	}
	const send = (screen: Screen) =>
		button(screen, "Upload and transcribe").click();

	it("are uploaded once everybody has agreed", async () => {
		await forEachPointer(async () => {
			const { screen, opened, onchange, fetched, inputsOf } =
				await recordings();
			await expect
				.element(button(screen, "Upload and transcribe"))
				.not.toBeInTheDocument();
			await userEvent.upload(field(screen, "Recording of the meeting"), FILE);
			await sees(screen, NOTICE.text);
			await expect
				.element(button(screen, "Upload and transcribe"))
				.toBeDisabled();
			await expectNoAxeViolations(screen.container);
			await agreed(screen).click();
			await send(screen);
			await sees(screen, /The recording was uploaded/);
			expect(inputsOf("startRecording")).toEqual([
				{
					...{ protocolId: "p1", name: "meeting.mp3", size: 5, seconds: 60 },
					...{ notice: "h1", everybodyAgreed: true },
				},
			]);
			expect(fetched.mock.calls.map(([path]) => path)).toEqual(
				[0, 1].map(
					(part) =>
						`/api/v1/plugins/tingbok/ai-assist/protocols/p1/recordings/r1/parts/${part}/pieces/0`,
				),
			);
			expect(opened.close).toHaveBeenCalledOnce();
			expect(onchange).toHaveBeenCalled();
			// The next one needs its own consent.
			await expect.element(agreed(screen)).not.toBeInTheDocument();
			await screen.unmount();
		});
	});

	it("say how far an upload is, and hold the page open", async () => {
		const gate = Promise.withResolvers<void>();
		let isFirst = true;
		const { screen } = await recordings(
			{
				recordings: [{ ...RECORDING, missing: [1], heard: 0 }],
			},
			{
				finishPart: async () => {
					if (!isFirst) await gate.promise;
					isFirst = false;
					return { finished: true };
				},
			},
		);
		const leave = () => {
			const event = new Event("beforeunload", { cancelable: true });
			window.dispatchEvent(event);
			return event.defaultPrevented;
		};
		await sees(screen, /The upload is not complete/);
		expect(leave()).toBe(false);
		await choose(screen);
		await send(screen);
		await sees(
			screen,
			"Uploading: 1 of 2 parts are done. Keep this page open.",
		);
		await lacks(screen, /The upload is not complete/);
		expect(leave()).toBe(true);
		await expect
			.element(field(screen, "Recording of the meeting"))
			.toBeDisabled();
		gate.resolve();
		await sees(screen, /The recording was uploaded/);
		expect(leave()).toBe(false);
	});

	it("say why an upload did not work", async () => {
		const { screen, answers, fetched, opened } = await recordings();
		await choose(screen);
		answers["startRecording"] = () => ({ problem: "notice" });
		await send(screen);
		await sees(screen, /The notice about data protection has changed/);
		await expect.element(agreed(screen)).not.toBeChecked();

		answers["startRecording"] = () => ({ id: "r1", missing: [0] });
		await agreed(screen).click();
		fetched.mockImplementation(async () => new Response(null, { status: 404 }));
		await send(screen);
		await sees(screen, /The server did not take the recording/);

		fetched.mockRejectedValue(new TypeError("offline"));
		await send(screen);
		await sees(screen, /The upload was interrupted/);
		expect(opened.close).toHaveBeenCalledTimes(3);
	});

	it("say when the browser cannot read a file", async () => {
		const { screen, inputsOf } = await recordings({
			load: async () => ({ openRecording: async () => undefined }),
		});
		await choose(screen);
		await send(screen);
		await sees(screen, /The browser cannot read this file/);
		expect(inputsOf("startRecording")).toEqual([]);
	});

	it("load what reads recordings only when it is needed, and wait before another try", async () => {
		const { screen, fetched } = await recordings(
			{ load: undefined, wait: undefined },
			{ startRecording: () => ({ id: "r1", missing: [0] }) },
		);
		await choose(screen);
		await send(screen);
		await sees(screen, /The browser cannot read this file/);

		const wav = new File([toneWav(1)], "short.wav", { type: "audio/wav" });
		await userEvent.upload(field(screen, "Recording of the meeting"), wav);
		fetched.mockRejectedValueOnce(new TypeError("offline"));
		await send(screen);
		await sees(screen, /The recording was uploaded/);
	});

	it("show what became of them, and can be tried again or deleted", async () => {
		const { screen, inputsOf, onchange, answers } = await recordings(
			{
				canUpload: false,
				recordings: [
					{ ...RECORDING, heard: 1, failed: "status-401" },
					{ ...RECORDING, id: "r2", name: "two.mp3", assigning: "waiting" },
					{ ...RECORDING, id: "r3", name: "three.mp3", assigning: "failed" },
				],
			},
			{
				retry: () => ({ queued: 1 }),
				removeRecording: () => ({ removed: true }),
			},
		);
		await sees(screen, /could not be transcribed: The service refused the key/);
		await sees(screen, /are being looked for in the transcript/);
		await sees(screen, /were not found in the transcript/);
		await expectNoAxeViolations(screen.container);
		await button(screen, "Try again: “meeting.mp3”").click();
		await button(screen, "Try again: “three.mp3”").click();
		await vi.waitFor(() =>
			expect(inputsOf("retry")).toEqual([
				{ protocolId: "p1", id: "r1" },
				{ protocolId: "p1", id: "r3" },
			]),
		);
		await button(screen, "Delete “two.mp3”").click();
		await answer(screen, "Cancel").click();
		expect(inputsOf("removeRecording")).toEqual([]);
		await button(screen, "Delete “two.mp3”").click();
		await answer(screen, "Delete recording").click();
		await vi.waitFor(() =>
			expect(inputsOf("removeRecording")).toEqual([
				{ protocolId: "p1", recordingId: "r2" },
			]),
		);
		await vi.waitFor(() => expect(onchange).toHaveBeenCalledTimes(3));
		delete answers["retry"];
		await button(screen, "Try again: “three.mp3”").click();
		await sees(screen, "That did not work. Try again.");
	});
});
