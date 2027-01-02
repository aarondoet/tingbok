import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import { TARGET_PROBLEMS } from "./actions.ts";
import ArchiveAdmin from "./ArchiveAdmin.svelte";
import client from "./client.ts";
import {
	correctionText,
	errorText,
	kindText,
	momentText,
	problemText,
	stateText,
	versionText,
} from "./labels.ts";
import Panel from "./Panel.svelte";
import TypeSettings from "./TypeSettings.svelte";
import { CORRECTIONS, KINDS, MOMENTS, STATES, VERSIONS } from "./types.ts";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:archive" as PluginId;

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
	return { screen, asked, answers };
}
type Screen = Awaited<ReturnType<typeof show>>["screen"];

const button = (screen: Screen, name: string) =>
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

it("adds the administration, the panel of a protocol and the section of a meeting type", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({ ui: { settingsPanel: add, slot: add } } as never);
	expect(await loaded(added)).toEqual([
		["admin", ArchiveAdmin],
		["protocol.view.footer", Panel, { order: 30 }],
		["type.form.section", TypeSettings, { order: 75 }],
	]);
});

it("has a text of its own for every code", () => {
	for (const texts of [
		KINDS.map(kindText),
		VERSIONS.map(versionText),
		CORRECTIONS.map(correctionText),
		MOMENTS.map(momentText),
		STATES.map(stateText),
		TARGET_PROBLEMS.map(problemText),
	]) {
		expect(new Set(texts).size).toBe(texts.length);
	}
	expect(
		["status-401", "status-507", "status-500", "timeout"].map(errorText),
	).toEqual([
		"The server refused the login, or the account may not write there.",
		"The storage of the server is full.",
		"The server answered with the status 500.",
		"The server could not be reached.",
	]);
});

describe("the administration", () => {
	const CLOUD = {
		id: "t1",
		name: "Cloud",
		kind: "webdav",
		address: "https://cloud.example.org/dav/",
		login: "archive",
		version: "public",
		correction: "keep",
		folder: "{type}",
		file: "{date}",
		tags: [],
		correspondent: "",
		documentType: "",
		waiting: 1,
		failed: 2,
	};
	const PAPERS = {
		...CLOUD,
		id: "t2",
		name: "Papers",
		kind: "paperless",
		address: "https://paperless.example.org/",
		login: "",
		version: "complete",
		correction: "replace",
		folder: "",
		tags: ["Minutes", "{year}"],
		correspondent: "Club",
		documentType: "Protocol",
		waiting: 0,
		failed: 0,
	};
	const file = (id: string, more: object = {}) => ({
		id,
		target: "Cloud",
		state: "queued",
		attempts: 0,
		lastError: null,
		createdAt: "2027-01-05T12:00:00Z",
		protocol: { slug: "bd-1", type: "Board", date: "2027-01-05" },
		...more,
	});
	const page = (more: Answers = {}, targets: object[] = [CLOUD, PAPERS]) =>
		show(
			ArchiveAdmin,
			{},
			{ targets: () => targets, unsent: () => [], ...more },
		);

	it("lists the targets and the files that have not arrived", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({
				unsent: () => [
					file("f1", { state: "failed", attempts: 9, lastError: "status-507" }),
					file("f2", { protocol: undefined }),
				],
			});
			await expect
				.element(screen.getByRole("rowheader", { name: "Cloud" }))
				.toBeVisible();
			await sees(screen, "Paperless-ngx");
			await sees(screen, "Complete version with internal parts");
			await sees(screen, "Waiting: 1, failed: 2");
			await sees(screen, "Board, January 5, 2027");
			await sees(screen, "A protocol you may not read");
			await sees(screen, "The storage of the server is full.");
			// Only where something failed can it be tried again.
			expect(
				screen.getByRole("button", { name: /^Try again/ }).elements(),
			).toHaveLength(1);
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("starts empty, waits for the targets, and says when they do not come", async () => {
		let arrive!: (value: unknown) => void;
		const waiting = await page({
			targets: () => new Promise((resolve) => (arrive = resolve)),
		});
		await sees(waiting.screen, "Loading the targets…");
		arrive([]);
		await sees(waiting.screen, "There is no target yet.");
		await sees(waiting.screen, "Everything has arrived.");
		await expectNoAxeViolations(waiting.screen.container);
		await waiting.screen.unmount();

		const { screen } = await show(ArchiveAdmin, {});
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"The targets could not be loaded. Reload the page to try again.",
			);
	});

	it("adds a folder with the keyboard", async () => {
		await forEachPointer(async () => {
			const { screen, asked } = await page({ saveTarget: () => ({}) }, []);
			const add = button(screen, "Add a target");
			await expect.element(add).toBeVisible();
			(add.element() as HTMLElement).focus();
			await userEvent.keyboard("{Enter}");
			await expect.element(field(screen, "Name")).toHaveFocus();
			await expectNoAxeViolations(screen.container);
			await userEvent.keyboard("Cloud");
			await field(screen, "Address").fill(CLOUD.address);
			await field(screen, "User name").fill("archive");
			await field(screen, "Password").fill("secret");
			await lacks(screen, /then leave Tingbok/);
			await field(screen, "Which PDF is filed").selectOptions("complete");
			await sees(screen, /then leave Tingbok/);
			await field(screen, "When a protocol is corrected").selectOptions(
				"replace",
			);
			await field(screen, "Folders").fill("{year}");
			(field(screen, "File name").element() as HTMLElement).focus();
			await userEvent.keyboard("{Enter}");
			await sees(screen, "The target was saved.");
			expect(asked).toHaveBeenCalledWith("saveTarget", {
				name: "Cloud",
				kind: "webdav",
				address: CLOUD.address,
				login: "archive",
				secret: "secret",
				version: "complete",
				correction: "replace",
				folder: "{year}",
				file: "{date} {type}",
				tags: [""],
				correspondent: "",
				documentType: "",
			});
			await expect.element(add).toHaveFocus();
			await screen.unmount();
		});
	});

	it("changes a target without showing its secret, and can be left", async () => {
		const { screen, asked } = await page({ saveTarget: () => ({}) });
		await button(screen, "Edit “Papers”").click();
		await expect
			.element(screen.getByRole("heading", { name: "Change “Papers”" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		await expect.element(field(screen, "API token")).toHaveValue("");
		await sees(screen, "Leave it empty to keep the stored one.");
		// The stored secret belongs to its address.
		await field(screen, "Address").fill("https://other.example.org/");
		await lacks(screen, "Leave it empty to keep the stored one.");
		await button(screen, "Cancel").click();
		await expect.element(button(screen, "Add a target")).toHaveFocus();

		await button(screen, "Edit “Papers”").click();
		await field(screen, "Service").selectOptions("webdav");
		await lacks(screen, "Leave it empty to keep the stored one.");
		await field(screen, "Service").selectOptions("paperless");
		await field(screen, "Title").fill("{type} {date}");
		await field(screen, "Tags").fill("A, {type}");
		await field(screen, "Correspondent").fill("Board");
		await field(screen, "Document type").fill("Record");
		await button(screen, "Save").click();
		await sees(screen, "The target was saved.");
		// What the page only shows stays out of it.
		const { waiting, failed, ...stored } = PAPERS;
		expect([waiting, failed]).toEqual([0, 0]);
		expect(asked).toHaveBeenCalledWith("saveTarget", {
			...stored,
			secret: "",
			file: "{type} {date}",
			tags: ["A", " {type}"],
			correspondent: "Board",
			documentType: "Record",
		});
	});

	it("says what is wrong with a target", async () => {
		let next: string | undefined;
		const { screen } = await page({
			saveTarget: () => {
				if (next === undefined) throw new Error("offline");
				return { problem: next };
			},
		});
		await button(screen, "Add a target").click();
		for (next of [...TARGET_PROBLEMS, undefined]) {
			await button(screen, "Save").click();
			await sees(
				screen,
				next === undefined
					? "The target was not saved. Try again."
					: problemText(next as (typeof TARGET_PROBLEMS)[number]),
			);
			await expectNoAxeViolations(screen.container);
		}
	});

	it("removes a target after asking", async () => {
		const { screen, asked, answers } = await page({
			removeTarget: () => ({ removed: true }),
		});
		const remove = button(screen, "Remove “Cloud”");
		await remove.click();
		await sees(screen, /What is in the archive stays there/);
		await expectNoAxeViolations(screen.container);
		await answer(screen, "Cancel").click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		expect(asked).not.toHaveBeenCalledWith("removeTarget", expect.anything());

		// The form of the removed target closes, and one for another target stays.
		for (const [edited, focused] of [
			["Edit “Cloud”", button(screen, "Add a target")],
			["Edit “Papers”", field(screen, "Name")],
		] as const) {
			await button(screen, edited).click();
			await remove.click();
			await answer(screen, "Remove target").click();
			await sees(screen, "The target was removed.");
			await expect.element(focused).toHaveFocus();
		}
		expect(asked).toHaveBeenCalledWith("removeTarget", { id: "t1" });
		answers["removeTarget"] = () => ({ removed: false });
		await remove.click();
		await answer(screen, "Remove target").click();
		await sees(screen, "That did not work. Try again.");
	});

	it("tests a target and tries failed files again", async () => {
		const { screen, asked, answers } = await page({
			testTarget: () => ({}),
			retry: () => ({ queued: 2 }),
		});
		await button(screen, "Test “Cloud”").click();
		await sees(screen, "“Cloud” answers, and the login works.");
		answers["testTarget"] = () => ({ problem: "status-404" });
		await button(screen, "Test “Cloud”").click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"“Cloud” does not work: There is nothing at this address.",
			);
		await button(screen, "Try again: failed files of “Cloud”").click();
		await sees(screen, "2 files are being sent again.");
		expect(asked).toHaveBeenCalledWith("retry", { id: "t1" });
		const refresh = button(screen, "Refresh");
		await expect.element(refresh).toHaveFocus();
		asked.mockClear();
		await refresh.click();
		await vi.waitFor(() => expect(asked).toHaveBeenCalledWith("unsent", {}));
		delete answers["testTarget"];
		await button(screen, "Test “Cloud”").click();
		await sees(screen, "That did not work. Try again.");
	});
});

describe("the panel of a protocol", () => {
	const entry = (id: string, more: object = {}) => ({
		id,
		name: `Target ${id}`,
		moment: "published",
		isReached: true,
		...more,
	});
	const panel = (
		targets: object[],
		answers: Answers = {},
		props: object = {},
	) =>
		show(
			Panel,
			{ protocolId: "p1", status: "published", canEdit: true, ...props },
			{ panel: () => ({ targets }), ...answers },
		);

	it("says what became of each file", async () => {
		await forEachPointer(async () => {
			const { screen } = await panel([
				entry("1", { state: "sent", sentAt: "2027-01-05T13:00" }),
				entry("2", { state: "queued" }),
				entry("3", { state: "failed", lastError: "rejected" }),
				entry("4", { moment: "signed" }),
				entry("5", { moment: "approved", isReached: false }),
				entry("6", { moment: "signed", isReached: false }),
			]);
			await sees(screen, /^Target 1: archived on January 5, 2027/);
			await sees(screen, "Target 2: waiting to be sent");
			await sees(screen, /^Target 3: failed\. Paperless-ngx did not accept/);
			await sees(screen, "Target 4: not archived");
			await sees(screen, "Target 5: is archived once the protocol is approved");
			await sees(screen, "Target 6: is archived once everybody has signed");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("sends the protocol", async () => {
		const { screen, asked, answers } = await panel([entry("1")], {
			send: () => ({ queued: 1 }),
		});
		await button(screen, "Send to the archive").click();
		await sees(screen, "The protocol is being sent to the archive.");
		expect(asked).toHaveBeenCalledWith("send", { protocolId: "p1" });
		for (const send of [
			() => ({ queued: 0 }),
			() => {
				throw new Error("offline");
			},
		]) {
			answers["send"] = send;
			await button(screen, "Send to the archive").click();
			await sees(screen, "The protocol was not sent. Try again.");
		}
	});

	it("offers nothing before the moment has come", async () => {
		const { screen } = await panel([
			entry("1", { moment: "approved", isReached: false }),
		]);
		await sees(screen, /^Target 1/);
		await expect
			.element(button(screen, "Send to the archive"))
			.not.toBeInTheDocument();
	});

	it("is for the editors of a published protocol", async () => {
		for (const props of [{ canEdit: false }, { status: "draft" }]) {
			const { screen, asked } = await panel([entry("1")], {}, props);
			await lacks(screen, "Archive");
			expect(asked).not.toHaveBeenCalled();
			await screen.unmount();
		}
		const none = await panel([]);
		await vi.waitFor(() => expect(none.asked).toHaveBeenCalled());
		await lacks(none.screen, "Archive");
	});

	it("says when the server does not answer", async () => {
		const { screen } = await show(Panel, {
			protocolId: "p1",
			status: "published",
			canEdit: true,
		});
		await sees(screen, /could not be loaded/);
		await expectNoAxeViolations(screen.container);
	});
});

describe("the section of a meeting type", () => {
	const STORED = {
		choices: [
			{ id: "t1", name: "Cloud", version: "public" },
			{ id: "t2", name: "Papers", version: "complete" },
		],
		moments: ["published", "approved"],
		targets: [],
		missing: 0,
	};

	/** The section in its form: `save` is what the form's Save button runs. */
	async function section(stored: object = {}, more: Answers = {}) {
		let registered: (() => Promise<boolean>) | undefined;
		const shown = await show(
			TypeSettings,
			{
				typeId: "board",
				registerSave: (run: () => Promise<boolean>) => {
					registered = run;
					return () => (registered = undefined);
				},
			},
			{
				typeSettings: () => ({ ...STORED, ...stored }),
				saveTypeSettings: () => ({ saved: true, missing: 0 }),
				...more,
			},
		);
		await vi.waitFor(() => expect(registered).toBeDefined());
		return { ...shown, save: () => registered!() };
	}

	it("chooses targets and when each of them gets a protocol", async () => {
		await forEachPointer(async () => {
			const { screen, asked, save } = await section({
				targets: [{ target: "t1", moment: "published" }],
			});
			await expect.element(field(screen, "Target 1")).toHaveValue("t1");
			await lacks(screen, /gets the complete version/);
			const add = button(screen, "Add a target");
			await add.click();
			await expect.element(field(screen, "Target 2")).toHaveFocus();
			await expect.element(field(screen, "Target 2")).toHaveValue("t2");
			// Every target is in use now.
			await expect.element(add).not.toBeInTheDocument();
			await sees(screen, /gets the complete version/);
			await expectNoAxeViolations(screen.container);
			await field(screen, "When (target 2)").selectOptions("approved");
			await expect(save()).resolves.toBe(true);
			await sees(screen, "The archive settings were saved.");
			expect(asked).toHaveBeenCalledWith("saveTypeSettings", {
				typeId: "board",
				targets: [
					{ target: "t1", moment: "published" },
					{ target: "t2", moment: "approved" },
				],
			});
			await button(screen, "Remove target 1").click();
			await expect.element(field(screen, "Target 2")).not.toBeInTheDocument();
			await expect.element(add).toHaveFocus();
			await field(screen, "Target 1").selectOptions("t1");
			await lacks(screen, /gets the complete version/);
			await screen.unmount();
		});
	});

	it("keeps a moment whose plugin is not active any more", async () => {
		const { screen, asked, save } = await section({
			targets: [{ target: "t1", moment: "signed" }],
		});
		await expect
			.element(field(screen, "When (target 1)"))
			.toHaveValue("signed");
		await expect(save()).resolves.toBe(true);
		expect(asked).toHaveBeenCalledWith("saveTypeSettings", {
			typeId: "board",
			targets: [{ target: "t1", moment: "signed" }],
		});
	});

	it("files earlier protocols after asking", async () => {
		const { screen, asked, answers, save } = await section(
			{},
			{
				saveTypeSettings: () => ({ saved: true, missing: 50 }),
				sendEarlier: () => ({ missing: 0 }),
			},
		);
		const send = button(screen, "File earlier protocols");
		await expect.element(send).not.toBeInTheDocument();
		await expect(save()).resolves.toBe(true);
		await sees(screen, "50 published protocols are not in the archive yet.");
		await send.click();
		await expect
			.element(screen.getByRole("dialog", { name: "File 50 protocols?" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		await answer(screen, "Cancel").click();
		expect(asked).not.toHaveBeenCalledWith("sendEarlier", expect.anything());
		await send.click();
		await answer(screen, "File protocols").click();
		await sees(screen, /The protocols are being filed/);
		expect(asked).toHaveBeenCalledWith("sendEarlier", { typeId: "board" });
		await expect.element(send).not.toBeInTheDocument();

		await save();
		delete answers["sendEarlier"];
		await send.click();
		await answer(screen, "File protocols").click();
		await sees(screen, "The protocols could not be filed. Try again.");
		await expect.element(send).toBeVisible();
	});

	it("says who creates targets when there are none", async () => {
		const { screen } = await section({ choices: [] });
		await sees(screen, /An administrator can create one/);
		await expectNoAxeViolations(screen.container);
	});

	it("says when the settings were not saved", async () => {
		const { screen, answers, save } = await section(
			{},
			{ saveTypeSettings: () => ({ saved: false, missing: 0 }) },
		);
		await expect(save()).resolves.toBe(false);
		await sees(screen, /a target no longer exists or was chosen twice/);
		delete answers["saveTypeSettings"];
		await expect(save()).resolves.toBe(false);
		await sees(screen, "The archive settings were not saved. Try again.");
	});

	it("cannot be saved before it was loaded", async () => {
		const registerSave = vi.fn();
		let arrive!: (value: unknown) => void;
		const props = { typeId: "board", registerSave };
		const loading = await show(TypeSettings, props, {
			typeSettings: () => new Promise((resolve) => (arrive = resolve)),
		});
		await sees(loading.screen, "Loading the archive settings…");
		expect(registerSave).not.toHaveBeenCalled();
		arrive(STORED);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledOnce());
		await loading.screen.unmount();
		registerSave.mockClear();
		const { screen } = await show(TypeSettings, props);
		await sees(screen, /could not be loaded/);
		expect(registerSave).not.toHaveBeenCalled();
	});
});
