import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import ChannelWidget from "./ChannelWidget.svelte";
import ChatAdmin from "./ChatAdmin.svelte";
import client from "./client.ts";
import { errorText } from "./labels.ts";
import TypeSettings from "./TypeSettings.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:chat" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	setContextProvider(() => undefined);
});

type Answers = Record<string, (input: never) => unknown>;

/** Renders a component of the plugin. An action without an answer fails, as without a connection. */
async function show(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	target: Component<any>,
	props: Record<string, unknown>,
	answers: Answers,
) {
	const asked = vi.fn(async (action: string, input: unknown) => {
		if (!(action in answers)) throw new Error("offline");
		return await answers[action]!(input as never);
	});
	const runtime = {
		slots: () => [],
		callAction: (_plugin: string, action: string, input: unknown) =>
			asked(action, input),
	};
	const screen = await render(Provide, {
		props: { runtime: runtime as never, scope: ID, target, props },
	});
	return { screen, asked };
}

it("adds the administration, the section of a meeting type and the control of a rule", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({
		ui: { settingsPanel: add, slot: add, settingWidget: add },
	} as never);
	expect(await loaded(added)).toEqual([
		["admin", ChatAdmin],
		["type.form.section", TypeSettings, { order: 65 }],
		["tingbok:chat/channel", ChannelWidget],
	]);
});

it("explains why a message was not sent", () => {
	expect(
		["status-404", "unresolved", "private-address", "not-https", "timeout"].map(
			errorText,
		),
	).toEqual([
		"The service answered with the error 404.",
		"The address leads to a server that does not exist.",
		"The address lies in a private network, and the operator has not allowed it.",
		"The address does not start with https://, and the operator has not allowed it.",
		"The service did not answer.",
	]);
});

describe("the administration", () => {
	const BOARD = {
		id: "c1",
		name: "Board room",
		kind: "slack",
		tag: "",
		locale: "en",
	};
	const CLUB = {
		id: "c2",
		name: "Club",
		kind: "apprise",
		tag: "minutes",
		locale: "de",
	};
	const entry = (id: string, more: object = {}) => ({
		id,
		channel: "Board room",
		occasion: "published",
		state: "sent",
		attempts: 1,
		lastError: null,
		createdAt: "2027-01-05T12:00:00Z",
		...more,
	});
	const page = (more: Answers = {}, channels: object[] = [BOARD, CLUB]) =>
		show(
			ChatAdmin,
			{},
			{
				channels: () => ({ channels, languages: ["en", "de"] }),
				messages: () => [],
				...more,
			},
		);

	it("lists the channels and what became of the messages", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({
				messages: () => [
					entry("m1", {
						state: "failed",
						attempts: 9,
						lastError: "status-404",
					}),
					entry("m2", { occasion: "rule" }),
				],
			});
			await expect
				.element(screen.getByRole("rowheader", { name: "Board room" }))
				.toBeVisible();
			await expect
				.element(screen.getByRole("cell", { name: "Apprise API" }))
				.toBeVisible();
			await expect.element(screen.getByText("Deutsch")).toBeVisible();
			await expect
				.element(screen.getByText("The service answered with the error 404."))
				.toBeVisible();
			await expect
				.element(screen.getByRole("cell", { name: "Rule" }))
				.toBeVisible();
			// Only a failed message can be sent again.
			expect(
				screen.getByRole("button", { name: /Send again/ }).elements(),
			).toHaveLength(1);
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("starts without channels and messages", async () => {
		const { screen } = await page({}, []);
		await expect
			.element(screen.getByText("There are no channels yet."))
			.toBeVisible();
		await expect
			.element(screen.getByText("No messages have been sent yet."))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("waits for the channels, and says when they do not come", async () => {
		let answer!: (value: unknown) => void;
		const waiting = await page({
			channels: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(waiting.screen.getByRole("status"))
			.toHaveTextContent("Loading the channels …");
		answer({ channels: [], languages: ["en"] });
		await expect
			.element(waiting.screen.getByText("There are no channels yet."))
			.toBeVisible();
		await waiting.screen.unmount();

		const { screen } = await show(ChatAdmin, {}, {});
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"The channels could not be loaded. Reload the page to try again.",
			);
	});

	it("adds a channel with the keyboard", async () => {
		await forEachPointer(async () => {
			const { screen, asked } = await page({ saveChannel: () => ({}) });
			const add = screen.getByRole("button", { name: "Add a channel" });
			await expect.element(add).toBeVisible();
			(add.element() as HTMLElement).focus();
			await userEvent.keyboard("{Enter}");
			await expect.element(screen.getByLabelText("Name")).toHaveFocus();
			await expect.element(screen.getByText(/incoming webhook/)).toBeVisible();
			await expect
				.element(screen.getByLabelText("Tag"))
				.not.toBeInTheDocument();
			await expectNoAxeViolations(screen.container);

			await userEvent.keyboard("Team");
			await screen.getByLabelText("Service").selectOptions("apprise");
			await expect
				.element(screen.getByText(/key of a stored configuration/))
				.toBeVisible();
			await screen
				.getByLabelText("Address")
				.fill("https://apprise.example.org/notify/x");
			await screen.getByLabelText("Tag").fill("board");
			await screen
				.getByLabelText("Language of the messages")
				.selectOptions("de");
			(
				screen
					.getByLabelText("Language of the messages")
					.element() as HTMLElement
			).focus();
			await userEvent.keyboard("{Tab}{Enter}");
			await expect
				.element(screen.getByText("The channel was saved."))
				.toBeVisible();
			expect(asked).toHaveBeenCalledWith("saveChannel", {
				name: "Team",
				kind: "apprise",
				address: "https://apprise.example.org/notify/x",
				tag: "board",
				locale: "de",
			});
			await expect.element(add).toHaveFocus();
			await screen.unmount();
		});
	});

	it("starts a channel in the language of the page", async () => {
		const { lang } = document.documentElement;
		const { screen } = await page();
		const language = screen.getByLabelText("Language of the messages");
		try {
			// The third one is a language the instance has no texts in.
			for (const [tag, chosen] of [
				["de", "de"],
				["en", "en"],
				["fr", "en"],
			] as const) {
				document.documentElement.lang = tag;
				await screen.getByRole("button", { name: "Add a channel" }).click();
				await expect.element(language).toHaveValue(chosen);
				await screen.getByRole("button", { name: "Cancel" }).click();
			}
		} finally {
			document.documentElement.lang = lang;
		}
	});

	it("changes a channel without showing its address, and can be left", async () => {
		const { screen, asked } = await page({ saveChannel: () => ({}) });
		await screen.getByRole("button", { name: "Edit Club" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Change “Club”" }))
			.toBeVisible();
		await expect.element(screen.getByLabelText("Address")).toHaveValue("");
		await expect
			.element(screen.getByText(/An address is stored/))
			.toBeVisible();
		// The stored address belongs to its service.
		await screen.getByLabelText("Service").selectOptions("slack");
		await expect
			.element(screen.getByText(/An address is stored/))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Add a channel" }))
			.toHaveFocus();

		await screen.getByRole("button", { name: "Edit Club" }).click();
		await screen.getByRole("button", { name: "Save channel" }).click();
		await expect
			.element(screen.getByText("The channel was saved."))
			.toBeVisible();
		expect(asked).toHaveBeenCalledWith("saveChannel", {
			id: "c2",
			name: "Club",
			kind: "apprise",
			address: "",
			tag: "minutes",
			locale: "de",
		});
	});

	it("says what is wrong with a channel", async () => {
		const problems = [
			["name", "Enter a name."],
			["name-taken", "Another channel has this name."],
			["address", /Enter a complete address/],
			["locale", "Choose a language of this instance."],
			["gone", "This channel was removed in the meantime."],
			["too-many", /as many channels as an instance can have/],
			[undefined, "The channel could not be saved. Try again."],
		] as const;
		let next: string | undefined;
		const { screen } = await page({
			saveChannel: () => {
				if (next === undefined) throw new Error("offline");
				return { problem: next };
			},
		});
		await screen.getByRole("button", { name: "Add a channel" }).click();
		for (const [problem, text] of problems) {
			next = problem;
			await screen.getByRole("button", { name: "Save channel" }).click();
			await expect.element(screen.getByText(text)).toBeVisible();
			await expectNoAxeViolations(screen.container);
		}
	});

	it("removes a channel after asking", async () => {
		const { screen, asked } = await page({
			removeChannel: () => ({ removed: true }),
		});
		const remove = screen.getByRole("button", { name: "Remove Board room" });
		await remove.click();
		const dialog = screen.getByRole("dialog");
		await expect
			.element(dialog.getByText(/send nothing there any more/))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(asked).not.toHaveBeenCalledWith("removeChannel", expect.anything());

		// The form of the removed channel closes, and one for another channel stays.
		for (const [edited, focused] of [
			[
				"Edit Board room",
				screen.getByRole("button", { name: "Add a channel" }),
			],
			["Edit Club", screen.getByLabelText("Name", { exact: true })],
		] as const) {
			await screen.getByRole("button", { name: edited }).click();
			await remove.click();
			await dialog.getByRole("button", { name: "Remove channel" }).click();
			await expect
				.element(screen.getByText("The channel was removed."))
				.toBeVisible();
			await expect.element(focused).toHaveFocus();
		}
		expect(asked).toHaveBeenCalledWith("removeChannel", { id: "c1" });
	});

	it("sends a test message and failed messages again", async () => {
		const { screen, asked } = await page({
			messages: () => [entry("m1", { state: "failed" })],
			testChannel: () => ({ queued: true }),
			sendAgain: () => ({ queued: true }),
		});
		await screen
			.getByRole("button", { name: "Send a test message to Club" })
			.click();
		await expect
			.element(screen.getByText(/A test message is on its way/))
			.toBeVisible();
		expect(asked).toHaveBeenCalledWith("testChannel", { id: "c2" });

		await screen
			.getByRole("button", { name: "Send again to Board room" })
			.click();
		await expect
			.element(screen.getByText("The message is on its way again."))
			.toBeVisible();
		expect(asked).toHaveBeenCalledWith("sendAgain", { id: "m1" });
		const refresh = screen.getByRole("button", { name: "Refresh" });
		await expect.element(refresh).toHaveFocus();
		asked.mockClear();
		await refresh.click();
		await vi.waitFor(() => expect(asked).toHaveBeenCalledWith("messages", {}));
	});

	it("says when something did not work", async () => {
		const answers: Answers = { testChannel: () => ({ queued: false }) };
		const { screen } = await page(answers);
		const test = screen.getByRole("button", { name: /message to Club/ });
		const failed = screen.getByText("That did not work. Try again.");
		await test.click();
		await expect.element(failed).toBeVisible();
		await screen.getByRole("button", { name: "Refresh" }).click();
		await expect.element(failed).not.toBeInTheDocument();
	});

	it("says when the server does not answer", async () => {
		const { screen } = await page();
		await screen.getByRole("button", { name: /message to Club/ }).click();
		await expect
			.element(screen.getByText("That did not work. Try again."))
			.toBeVisible();
	});
});

describe("the section of a meeting type", () => {
	const CHOICES = [
		{ id: "c1", name: "Board room" },
		{ id: "c2", name: "Club" },
	];
	const EVENTS = ["published", "motion-decided"];

	/** The section in its form: `save` is what the form's Save button runs. */
	async function section(
		stored: object,
		saveTypeSettings: () => unknown = () => ({ saved: true }),
	) {
		let registered: (() => Promise<boolean>) | undefined;
		const { screen, asked } = await show(
			TypeSettings,
			{
				typeId: "t1",
				registerSave: (run: () => Promise<boolean>) => {
					registered = run;
					return () => (registered = undefined);
				},
			},
			{
				typeSettings: () => ({
					choices: CHOICES,
					events: EVENTS,
					channels: [],
					...stored,
				}),
				saveTypeSettings,
			},
		);
		await vi.waitFor(() => expect(registered).toBeDefined());
		return { screen, asked, save: () => registered!() };
	}

	it("chooses channels and what is announced in each", async () => {
		await forEachPointer(async () => {
			const { screen, asked, save } = await section({
				channels: [{ channel: "c2", events: ["published"] }],
			});
			await expect
				.element(screen.getByLabelText("Channel 1"))
				.toHaveValue("c2");
			const add = screen.getByRole("button", { name: "Add a chat channel" });
			await add.click();
			await expect.element(screen.getByLabelText("Channel 2")).toHaveFocus();
			await expect
				.element(screen.getByLabelText("Channel 2"))
				.toHaveValue("c1");
			// Every channel is in use now.
			await expect.element(add).not.toBeInTheDocument();
			await expectNoAxeViolations(screen.container);

			const second = screen.getByRole("group", {
				name: "Announce in channel 2",
			});
			await second.getByLabelText("Motion decided").click();
			await second.getByLabelText("Protocol published").click();
			await expect(save()).resolves.toBe(true);
			await expect
				.element(screen.getByText("The chat channels were saved."))
				.toBeVisible();
			expect(asked).toHaveBeenCalledWith("saveTypeSettings", {
				typeId: "t1",
				channels: [
					{ channel: "c2", events: ["published"] },
					{ channel: "c1", events: ["motion-decided"] },
				],
			});
			await screen.unmount();
		});
	});

	it("moves to another channel", async () => {
		const { screen, asked, save } = await section({
			channels: [{ channel: "c1", events: ["published"] }],
		});
		await screen.getByLabelText("Channel 1").selectOptions("c2");
		await expect(save()).resolves.toBe(true);
		expect(asked).toHaveBeenCalledWith("saveTypeSettings", {
			typeId: "t1",
			channels: [{ channel: "c2", events: ["published"] }],
		});
	});

	it("says that a channel without events is removed, and removes one", async () => {
		const { screen } = await section({
			channels: [{ channel: "c1", events: ["published"] }],
		});
		await screen.getByLabelText("Protocol published").click();
		await expect
			.element(screen.getByText(/It is removed when you save/))
			.toBeVisible();
		await screen.getByRole("button", { name: "Remove channel 1" }).click();
		await expect
			.element(screen.getByLabelText("Channel 1"))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Add a chat channel" }))
			.toHaveFocus();
	});

	it("says who creates channels when there are none", async () => {
		const { screen } = await section({ choices: [] });
		await expect
			.element(screen.getByText(/An administrator creates them/))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("says when the channels were not saved", async () => {
		const refused = await section({}, () => ({ saved: false }));
		await expect(refused.save()).resolves.toBe(false);
		await expect
			.element(
				refused.screen.getByText(/a channel was removed in the meantime/),
			)
			.toBeVisible();
		await refused.screen.unmount();

		const failed = await section({}, () => {
			throw new Error("offline");
		});
		await expect(failed.save()).resolves.toBe(false);
		await expect
			.element(
				failed.screen.getByText(
					"The chat channels could not be saved. Try again.",
				),
			)
			.toBeVisible();
	});

	it("cannot be saved before it was loaded", async () => {
		const registerSave = vi.fn();
		let answer!: (value: unknown) => void;
		const props = { typeId: "t1", registerSave };
		const loading = await show(TypeSettings, props, {
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(loading.screen.getByRole("status"))
			.toHaveTextContent("Loading the chat channels …");
		expect(registerSave).not.toHaveBeenCalled();
		answer({ choices: [], events: [], channels: [] });
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledOnce());
		await loading.screen.unmount();
		registerSave.mockClear();

		const { screen } = await show(TypeSettings, props, {});
		await expect
			.element(screen.getByText(/The chat channels could not be loaded/))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});
});

describe("the channel of a rule", () => {
	const widget = (value: string, answers: Answers) => {
		const onchange = vi.fn();
		return show(
			ChannelWidget,
			{ value, label: "Channel", hint: "A hint", onchange },
			answers,
		).then(({ screen }) => ({ screen, onchange }));
	};
	const choices = () => [{ id: "c1", name: "Board room" }];

	it("is chosen from the channels", async () => {
		await forEachPointer(async () => {
			const { screen, onchange } = await widget("", { choices });
			const select = screen.getByLabelText("Channel");
			await expect
				.element(screen.getByRole("option", { name: "Board room" }))
				.toBeInTheDocument();
			await expect.element(screen.getByText("A hint")).toBeVisible();
			await select.selectOptions("c1");
			expect(onchange).toHaveBeenCalledExactlyOnceWith("c1");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("keeps a channel that was removed until another one is chosen", async () => {
		const { screen } = await widget("c9", { choices });
		await expect
			.element(screen.getByRole("option", { name: "Removed channel" }))
			.toBeInTheDocument();
		await expect.element(screen.getByLabelText("Channel")).toHaveValue("c9");
	});

	it("says when there is none to choose", async () => {
		const { screen } = await widget("", {});
		await expect
			.element(screen.getByText(/an administrator has to create one/))
			.toBeVisible();
	});
});
