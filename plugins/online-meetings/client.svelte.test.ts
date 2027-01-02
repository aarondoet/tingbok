import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import type { RoomAnswer } from "./actions.ts";
import client from "./client.ts";
import JoinPage from "./JoinPage.svelte";
import RoomPanel from "./RoomPanel.svelte";
import RoomStatus from "./RoomStatus.svelte";
import TypeSettings from "./TypeSettings.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:online-meetings" as PluginId;

let locale = "en";
beforeEach(() => {
	locale = "en";
	setContextProvider(() => ({ locale, sources: [0], epoch: 0 }));
});
afterEach(() => {
	vi.useRealTimers();
	setContextProvider(() => undefined);
});

const EARLY: RoomAnswer = {
	state: "early",
	room: "Board 2026-12-24",
	slug: "board-1",
	opensAt: "2026-12-24T17:45",
	opensInSeconds: 600,
};
const OPEN: RoomAnswer = {
	state: "open",
	room: "Board 2026-12-24",
	slug: "board-1",
	joinUrl: "/api/v1/plugins/tingbok/online-meetings/join/p1",
};
const ENDED: RoomAnswer = {
	state: "ended",
	room: "Board 2026-12-24",
	slug: "board-1",
};

type Call = (action: string, input: unknown) => Promise<unknown>;

/** Renders a component of the plugin, with its actions answered by `call`. */
async function show(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	target: Component<any>,
	props: Record<string, unknown>,
	call: Call = () => Promise.reject(new Error("no action expected")),
) {
	const asked = vi.fn(call);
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

it("adds the join page, the panel of a protocol and the section of a meeting type", async () => {
	const added: unknown[][] = [];
	const ui = {
		route: (...args: unknown[]) => added.push(args),
		slot: (...args: unknown[]) => added.push(args),
	};
	client.setup({ ui } as never);
	expect(await loaded(added)).toEqual([
		["/join", JoinPage, { title: expect.anything() }],
		["protocol.sidebar", RoomPanel, { order: 15 }],
		["type.form.section", TypeSettings, { order: 50 }],
	]);
});

describe("the panel of a protocol", () => {
	it("shows the link when the room is open", async () => {
		await forEachPointer(async () => {
			const { screen, asked } = await show(
				RoomPanel,
				{ protocolId: "p1" },
				async () => OPEN,
			);
			const link = screen.getByRole("link", {
				name: /Join the online meeting/,
			});
			await expect.element(link).toHaveAttribute("href", OPEN.joinUrl);
			await expect.element(link).toHaveAttribute("target", "_blank");
			expect(asked).toHaveBeenCalledExactlyOnceWith("status", {
				protocol: "p1",
			});
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("says when the room opens, in the language of the page", async () => {
		for (const [language, text] of [
			["en", /You can join from .*2026/],
			["de", /Der Beitritt ist ab .*2026.* möglich/],
		] as const) {
			locale = language;
			const { screen } = await show(
				RoomPanel,
				{ protocolId: "p1" },
				async () => EARLY,
			);
			await expect.element(screen.getByText(text)).toBeVisible();
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		}
	});

	it("takes no space without an online meeting and after it", async () => {
		for (const answer of [{ state: "none" }, ENDED]) {
			const { screen, asked } = await show(
				RoomPanel,
				{ protocolId: "p1" },
				async () => answer,
			);
			await vi.waitFor(() => expect(asked).toHaveBeenCalled());
			await expect.element(screen.getByRole("heading")).not.toBeInTheDocument();
			await screen.unmount();
		}
	});

	it("says that the status could not be loaded", async () => {
		const { screen } = await show(RoomPanel, { protocolId: "p1" });
		await expect
			.element(screen.getByText("The online meeting could not be loaded."))
			.toBeVisible();
	});
});

describe("the wait for the room", () => {
	const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

	it("asks again when the room opens, and then shows the link", async () => {
		vi.useFakeTimers();
		const { screen, asked } = await show(
			RoomStatus,
			{ protocolId: "p1", answer: EARLY },
			async () => OPEN,
		);
		await wait(599);
		expect(asked).not.toHaveBeenCalled();
		await wait(1);
		expect(asked).toHaveBeenCalledExactlyOnceWith("status", { protocol: "p1" });
		vi.useRealTimers();
		await expect.element(screen.getByRole("link")).toBeVisible();
	});

	it("asks every hour for a meeting that is far away, and a minute after a failure", async () => {
		vi.useFakeTimers();
		const answers = [
			async () => ({ ...EARLY, opensInSeconds: 90_000 }),
			() => Promise.reject(new Error("offline")),
			async () => ({ ...EARLY, opensInSeconds: 0 }),
			async () => ENDED,
		];
		const { screen, asked } = await show(
			RoomStatus,
			{ protocolId: "p1", answer: { ...EARLY, opensInSeconds: 1e7 } },
			() => answers.shift()!(),
		);
		for (const [seconds, calls] of [
			[3600, 1],
			[3600, 2],
			[59, 2],
			[1, 3],
			[4, 3],
			[1, 4],
			[7200, 4],
		] as const) {
			await wait(seconds);
			expect(asked).toHaveBeenCalledTimes(calls);
		}
		vi.useRealTimers();
		await expect
			.element(screen.getByText("This online meeting is over."))
			.toBeVisible();
	});

	it("stops with the page", async () => {
		vi.useFakeTimers();
		const { screen, asked } = await show(RoomStatus, {
			protocolId: "p1",
			answer: EARLY,
		});
		await screen.unmount();
		await wait(7200);
		expect(asked).not.toHaveBeenCalled();
	});
});

describe("the join page", () => {
	const page = (output?: RoomAnswer, params = {}) =>
		show(JoinPage, {
			data: {
				params: { protocol: "p1", ...params },
				...(output === undefined ? {} : { output }),
			},
		});

	it("shows the meeting, the link into it and the way to its protocol", async () => {
		await forEachPointer(async () => {
			const { screen } = await page(OPEN);
			await expect
				.element(screen.getByRole("heading", { level: 1 }))
				.toHaveTextContent("Online meeting");
			await expect.element(screen.getByText("Board 2026-12-24")).toBeVisible();
			await expect
				.element(screen.getByRole("link", { name: /Join/ }))
				.toHaveAttribute("href", OPEN.joinUrl);
			await expect
				.element(screen.getByRole("link", { name: "Open the protocol" }))
				.toHaveAttribute("href", "/protocols/board-1");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("tells people who are early to come back", async () => {
		const { screen } = await page(EARLY);
		await expect.element(screen.getByText(/You can join from/)).toBeVisible();
		await expect
			.element(screen.getByText(/Open this page again then/))
			.toBeVisible();
	});

	it("lets people who waited on it into the room", async () => {
		vi.useFakeTimers();
		const { screen } = await show(
			JoinPage,
			{ data: { params: { protocol: "p1" }, output: EARLY } },
			async () => OPEN,
		);
		await vi.advanceTimersByTimeAsync(600_000);
		vi.useRealTimers();
		await expect
			.element(screen.getByRole("link", { name: /Join/ }))
			.toBeVisible();
		await expect
			.element(screen.getByText(/Open this page again then/))
			.not.toBeInTheDocument();
	});

	it("says that there is nothing to join, also without a protocol", async () => {
		for (const { screen } of [
			await page({ state: "none" }),
			await show(JoinPage, { data: { params: {} } }),
		]) {
			await expect
				.element(screen.getByText(/There is no online meeting here/).first())
				.toBeVisible();
			await expect.element(screen.getByRole("link")).not.toBeInTheDocument();
			await screen.unmount();
		}
	});

	it("explains a failed attempt and offers the link again", async () => {
		const { screen } = await page(OPEN, { failed: "1" });
		await expect
			.element(screen.getByText(/The video server did not let you in/))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: /Join/ }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});
});

describe("the section of a meeting type", () => {
	const STORED = {
		provider: "none",
		services: [],
		openMinutes: 15,
		jitsiUrl: "",
		jitsiAppId: "",
		jitsiSecretStored: false,
		bbbUrl: "",
		bbbSecretStored: false,
	};

	/** The section in its form: `save` is what the form's Save button runs. */
	async function section(
		stored: Partial<Record<keyof typeof STORED, unknown>> = {},
		save: Call = async () => ({}),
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
			(action, input) =>
				action === "typeSettings"
					? Promise.resolve({ ...STORED, ...stored })
					: save(action, input),
		);
		await vi.waitFor(() => expect(registered).toBeDefined());
		return { screen, asked, save: () => registered!() };
	}

	it("shows the fields of the chosen server only", async () => {
		await forEachPointer(async () => {
			const { screen } = await section();
			const server = screen.getByLabelText("Video server");
			await expect.element(server).toHaveValue("none");
			await expect
				.element(screen.getByLabelText(/Minutes the room opens/))
				.not.toBeInTheDocument();
			await expectNoAxeViolations(screen.container);
			for (const [value, address, other] of [
				["jitsi", /Address of the Jitsi/, /Address of the BigBlueButton/],
				[
					"bigbluebutton",
					/Address of the BigBlueButton/,
					/Address of the Jitsi/,
				],
			] as const) {
				await server.selectOptions(value);
				await expect.element(screen.getByLabelText(address)).toBeVisible();
				await expect
					.element(screen.getByLabelText(other))
					.not.toBeInTheDocument();
				await expect
					.element(screen.getByLabelText(/Minutes the room opens/))
					.toHaveValue(15);
				await expectNoAxeViolations(screen.container);
			}
			await screen.unmount();
		});
	});

	it("offers the services of other plugins, which need nothing here but the minutes", async () => {
		const services = [{ key: "example:talk/rooms", label: "Talk rooms" }];
		const { screen, asked, save } = await section({ services });
		await screen.getByLabelText("Video server").selectOptions("Talk rooms");
		await expect
			.element(screen.getByLabelText(/Minutes the room opens/))
			.toBeVisible();
		await expect
			.element(screen.getByLabelText(/Address of/))
			.not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
		await expect(save()).resolves.toBe(true);
		const [, sent] = asked.mock.calls.find(
			([action]) => action === "saveTypeSettings",
		)!;
		expect(sent).toMatchObject({ provider: "example:talk/rooms" });
		expect(sent).not.toHaveProperty("services");
	});

	it("keeps showing the chosen service while its plugin does not run", async () => {
		const provider = "example:talk/rooms";
		const { screen, asked, save } = await section({ provider });
		await expect
			.element(screen.getByLabelText("Video server"))
			.toHaveValue(provider);
		await expect
			.element(
				screen.getByRole("option", {
					name: "example:talk/rooms (its plugin is not running)",
				}),
			)
			.toBeInTheDocument();
		await expect(save()).resolves.toBe(true);
		expect(asked).toHaveBeenCalledWith(
			"saveTypeSettings",
			expect.objectContaining({ provider }),
		);
	});

	it("saves everything that was entered for a server", async () => {
		for (const [provider, entered] of [
			[
				"jitsi",
				{
					jitsiUrl: ["Address of the Jitsi", "https://meet.example.org"],
					jitsiAppId: ["App ID", "app"],
					jitsiSecret: ["App secret", "one"],
				},
			],
			[
				"bigbluebutton",
				{
					bbbUrl: ["Address of the BigBlueButton", "https://bbb.example.org"],
					bbbSecret: ["Shared secret", "two"],
				},
			],
		] as const) {
			const { screen, asked, save } = await section({ provider });
			for (const [label, value] of Object.values(entered))
				await screen.getByLabelText(new RegExp(label)).fill(value);
			await expect(save()).resolves.toBe(true);
			expect(asked).toHaveBeenCalledWith(
				"saveTypeSettings",
				expect.objectContaining({
					provider,
					...Object.fromEntries(
						Object.entries(entered).map(([name, [, value]]) => [name, value]),
					),
				}),
			);
			await screen.unmount();
		}
	});

	it("saves what was entered with the form, and forgets the secret", async () => {
		const { screen, asked, save } = await section({
			provider: "jitsi",
			jitsiUrl: "https://meet.example.org",
			jitsiAppId: "app",
			jitsiSecretStored: true,
		});
		await expect.element(screen.getByText(/A secret is stored/)).toBeVisible();
		await screen.getByLabelText("App secret").fill("new secret");
		await screen.getByLabelText(/Minutes the room opens/).fill("30");
		await expect(save()).resolves.toBe(true);
		expect(asked).toHaveBeenCalledWith("saveTypeSettings", {
			typeId: "t1",
			provider: "jitsi",
			openMinutes: 30,
			jitsiUrl: "https://meet.example.org",
			jitsiAppId: "app",
			jitsiSecret: "new secret",
			bbbUrl: "",
			bbbSecret: "",
		});
		await expect
			.element(
				screen.getByText("The settings of the online meetings were saved."),
			)
			.toBeVisible();
		await expect.element(screen.getByLabelText("App secret")).toHaveValue("");
	});

	it("marks the field that keeps it from being saved", async () => {
		for (const [provider, problem, label, text] of [
			["jitsi", "provider", "Video server", /not offered any more/],
			["jitsi", "open-minutes", /Minutes the room/, /a whole number from 0/],
			["jitsi", "jitsi-url", /Address of the Jitsi/, /after the name of the/],
			["jitsi", "jitsi-secret", "App secret", /this address and app ID/],
			["bigbluebutton", "bbb-url", /Address of the Big/, /without parameters/],
			["bigbluebutton", "bbb-secret", "Shared secret", /belongs to this addr/],
		] as const) {
			const { screen, save } = await section(
				{ provider, bbbSecretStored: true },
				async () => ({ problem }),
			);
			await expect(save()).resolves.toBe(false);
			await expect.element(screen.getByText(text)).toBeVisible();
			await expect
				.element(screen.getByLabelText(label))
				.toHaveAttribute("aria-invalid", "true");
			await expect
				.element(screen.getByText(/were not saved. Check the marked field/))
				.toBeVisible();
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		}
	});

	it("sends minutes that were cleared as no valid number", async () => {
		const { screen, asked, save } = await section({ provider: "jitsi" });
		await screen.getByLabelText(/Minutes the room opens/).fill("");
		await save();
		expect(asked).toHaveBeenCalledWith(
			"saveTypeSettings",
			expect.objectContaining({ openMinutes: -1 }),
		);
	});

	it("says when the settings could not be loaded or saved", async () => {
		const { screen: broken } = await show(TypeSettings, {
			typeId: "t1",
			registerSave: () => {
				throw new Error("nothing to save");
			},
		});
		await expect.element(broken.getByText(/could not be loaded/)).toBeVisible();
		await broken.unmount();

		const { screen, save } = await section({}, () =>
			Promise.reject(new Error("offline")),
		);
		await expect(save()).resolves.toBe(false);
		await expect.element(screen.getByText(/could not be saved/)).toBeVisible();
	});
});
