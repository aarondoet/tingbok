import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import type { Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import WithConfirmations from "../../tests/helpers/WithConfirmations.svelte";
import {
	type ProtocolView,
	SETTINGS_PROBLEMS,
	SIGN_PROBLEMS,
} from "./actions.ts";
import client from "./client.ts";
import DetailsPage from "./DetailsPage.svelte";
import Downloads from "./Downloads.svelte";
import { settingsProblem, signProblem } from "./labels.ts";
import ListPage from "./ListPage.svelte";
import Panel from "./Panel.svelte";
import { protocolPage, publishedPath, ROOT_PATH, signedPath } from "./paths.ts";
import TypeSettings from "./TypeSettings.svelte";
import { NAME_MAX, ROLES_MAX } from "./types.ts";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:signatures" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	history.replaceState(history.state, "", location.pathname + location.search);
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
		access: () => ({ get: () => undefined }),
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
const link = (screen: Screen, name: string) =>
	screen.getByRole("link", { name, exact: true });
/** A required field has more in its label than its name. */
const field = (screen: Screen, name: string) =>
	screen.getByLabelText(name, { exact: false });
const sees = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text).first()).toBeVisible();
const lacks = (screen: Screen, text: string | RegExp) =>
	expect.element(screen.getByText(text)).not.toBeInTheDocument();
/** Answers the question of a dialog. */
const answer = (screen: Screen, name: string) =>
	screen.getByRole("dialog").getByRole("button", { name, exact: true });
const goesTo = (screen: Screen, name: string, href: string) =>
	expect.element(link(screen, name)).toHaveAttribute("href", href);

const HASH = "a".repeat(64);
const INTERNAL_HASH = "b".repeat(64);
const VIEW: ProtocolView = {
	requestId: "r1",
	state: "open",
	level: "simple",
	timeZone: "Europe/Berlin",
	roles: [
		{ id: "chair", name: "Chair" },
		{ id: "writer", name: "Minute taker" },
	],
	publicHash: HASH,
};
const BY_ANNA = { name: "Anna Albers", at: "2027-03-28T18:00" };
const SIGNED: ProtocolView = {
	...VIEW,
	state: "signed",
	roles: [
		{ ...VIEW.roles[0]!, signature: BY_ANNA },
		// Forgotten since.
		{ ...VIEW.roles[1]!, signature: { at: "2027-03-29T09:30" } },
	],
};
const OWN = {
	roles: ["chair"],
	mayRead: true,
	confirmedUntil: "2027-03-28T18:05",
};

it("adds its pages, the panel, the downloads and the roles of a meeting type", async () => {
	const added: unknown[][] = [];
	const add = (...args: unknown[]) => added.push(args);
	client.setup({
		ui: { route: add, navItem: add, slot: add },
		availability: (name: string) => name,
	} as never);
	expect(await loaded(added)).toEqual([
		["/", ListPage, { title: expect.any(Function) }],
		["/protocol", DetailsPage, { title: expect.any(Function), public: true }],
		[
			{
				label: expect.any(Function),
				href: "/x/tingbok/signatures",
				order: 46,
				when: "signer",
			},
		],
		["protocol.view.footer", Panel, { order: 20 }],
		["protocol.downloads", Downloads, { order: 20 }],
		["type.form.section", TypeSettings, { order: 70 }],
	]);
});

it("has a text for every problem", () => {
	expect(new Set(SIGN_PROBLEMS.map(signProblem)).size).toBe(
		SIGN_PROBLEMS.length,
	);
	expect(new Set(SETTINGS_PROBLEMS.map(settingsProblem)).size).toBe(
		SETTINGS_PROBLEMS.length,
	);
});

it("knows the addresses of its pages and files", () => {
	expect(protocolPage("bd 1")).toBe("/protocols/bd%201#signatures");
	expect(signedPath("bd-1", "public")).toBe(
		"/api/v1/plugins/tingbok/signatures/protocols/bd-1/signed.pdf",
	);
	expect(signedPath("bd-1", "internal")).toBe(
		"/api/v1/plugins/tingbok/signatures/protocols/bd-1/signed.pdf?version=internal",
	);
	expect(publishedPath("bd-1", "public")).toBe("/protocols/bd-1/export.pdf");
	expect(publishedPath("bd-1", "internal")).toBe(
		"/protocols/bd-1/export.pdf?version=internal",
	);
});

describe("the page of those to sign", () => {
	const page = (output: object) =>
		show(ListPage, {
			data: { output: { protocols: [], more: false, ...output } },
		});
	const ROW = {
		slug: "bd-1",
		typeName: "Board",
		date: "2027-03-28",
		roles: ["Chair", "Deputy"],
		since: "2027-03-30",
	};

	it("lists the protocols with their roles", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({ protocols: [ROW], more: true });
			await goesTo(
				screen,
				"Board, March 28, 2027",
				"/protocols/bd-1#signatures",
			);
			await sees(screen, "Chair or Deputy");
			await sees(screen, "Mar 30, 2027");
			await sees(screen, "Only the first 1 are shown.");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
			const all = await page({ protocols: [ROW] });
			await lacks(all.screen, /^Only the first/);
			await all.screen.unmount();
		});
	});

	it("says when nothing is waiting", async () => {
		const { screen } = await page({});
		await sees(screen, "Nothing is waiting for your signature.");
		await expectNoAxeViolations(screen.container);
	});
});

describe("the page about the signatures", () => {
	const page = (view?: ProtocolView) =>
		show(DetailsPage, {
			data: {
				output:
					view === undefined
						? {}
						: {
								protocol: {
									slug: "bd-1",
									typeName: "Board",
									date: "2027-03-28",
									view,
								},
							},
			},
		});

	it("shows who signed, the checksums and the signed copies", async () => {
		await forEachPointer(async () => {
			const { screen } = await page({ ...SIGNED, internalHash: INTERNAL_HASH });
			await sees(screen, "Board, March 28, 2027");
			await sees(
				screen,
				"Everybody who has to sign this protocol has signed it.",
			);
			await sees(screen, /^Anna Albers, Mar 28, 2027/);
			await sees(screen, /^Name removed, Mar 29, 2027/);
			await sees(screen, HASH);
			await sees(screen, INTERNAL_HASH);
			await sees(screen, "Times are in the time zone Europe/Berlin.");
			await sees(screen, /^The signed PDF starts with the published file/);
			await goesTo(screen, "Signed PDF", signedPath("bd-1", "public"));
			await goesTo(
				screen,
				"Signed PDF (complete)",
				signedPath("bd-1", "internal"),
			);
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("shows what is missing, and only what the reader may read", async () => {
		const open = await page(VIEW);
		await sees(open.screen, "This protocol is waiting for signatures.");
		expect(open.screen.getByText("Missing").elements()).toHaveLength(2);
		await lacks(open.screen, "Complete version");
		await lacks(open.screen, "Signed PDF");
		await expectNoAxeViolations(open.screen.container);
		await open.screen.unmount();
		const { screen } = await page(SIGNED);
		await expect.element(link(screen, "Signed PDF")).toBeVisible();
		await lacks(screen, "Signed PDF (complete)");
	});

	it("says how signatures with certificates are checked", async () => {
		const { screen } = await page({ ...SIGNED, level: "advanced" });
		await sees(screen, /so a PDF reader can check them/);
		await goesTo(screen, "Root certificate", ROOT_PATH);
		await expectNoAxeViolations(screen.container);
	});

	it("says when there is nothing to show", async () => {
		const { screen } = await page();
		await sees(screen, "There are no signatures to show for this protocol.");
		await expectNoAxeViolations(screen.container);
	});
});

describe("the links beside the PDF", () => {
	const links = (view: ProtocolView | undefined, status = "published") =>
		show(
			Downloads,
			{ protocolId: "p1", slug: "bd-1", status },
			{ panel: () => ({ view, mayRequest: false }) },
		);
	const DETAILS = "/p/x/tingbok/signatures/protocol?slug=bd-1";

	it("lead to the signed copies and to the signatures", async () => {
		await forEachPointer(async () => {
			const { screen } = await links({
				...SIGNED,
				internalHash: INTERNAL_HASH,
			});
			await goesTo(screen, "Signed PDF", signedPath("bd-1", "public"));
			await goesTo(
				screen,
				"Signed PDF (complete)",
				signedPath("bd-1", "internal"),
			);
			await goesTo(screen, "Signatures", DETAILS);
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
		const { screen } = await links(SIGNED);
		await expect.element(link(screen, "Signed PDF")).toBeVisible();
		await lacks(screen, "Signed PDF (complete)");
	});

	it("offer no signed copy before everybody has signed", async () => {
		const { screen } = await links(VIEW);
		await goesTo(screen, "Signatures", DETAILS);
		await lacks(screen, "Signed PDF");
	});

	it("are missing without signatures, in a draft and without an answer", async () => {
		const none = await links(undefined);
		await expect.poll(() => none.inputs("panel")).toHaveLength(1);
		await expect.element(none.screen.getByRole("link")).not.toBeInTheDocument();
		await none.screen.unmount();
		const draft = await links(SIGNED, "draft");
		await expect
			.element(draft.screen.getByRole("link"))
			.not.toBeInTheDocument();
		expect(draft.inputs("panel")).toEqual([]);
		await draft.screen.unmount();
		const offline = await show(Downloads, {
			protocolId: "p1",
			slug: "bd-1",
			status: "published",
		});
		await expect.poll(() => offline.inputs("panel")).toHaveLength(1);
		await expect
			.element(offline.screen.getByRole("link"))
			.not.toBeInTheDocument();
	});
});

const panel = (found: object, answers: Answers = {}, props: object = {}) =>
	show(
		Panel,
		{ protocolId: "p1", status: "published", canEdit: false, ...props },
		{
			panel: () => ({ slug: "bd-1", mayRequest: false, ...found }),
			...answers,
		},
	);

describe("the panel of a protocol", () => {
	it("shows who signed, and to an editor what unpublishing does", async () => {
		await forEachPointer(async () => {
			const { screen } = await panel({ view: SIGNED }, {}, { canEdit: true });
			await sees(screen, /^Anna Albers/);
			await sees(
				screen,
				"Unpublishing this protocol makes its signatures void.",
			);
			await lacks(screen, "Your signature");
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
		const reader = await panel({ view: SIGNED });
		await sees(reader.screen, /^Anna Albers/);
		await lacks(reader.screen, /^Unpublishing/);
	});

	it("shows the signatures that became void", async () => {
		const { screen } = await panel({
			voided: {
				at: "2027-04-01T10:00",
				signatures: [
					{ role: "Chair", ...BY_ANNA },
					{ role: "Minute taker", at: "2027-03-29T09:30" },
				],
			},
		});
		await sees(screen, "Earlier signatures are void");
		await sees(screen, /withdrawn on Apr 1, 2027/);
		await sees(screen, /^Chair: Anna Albers, Mar 28, 2027/);
		await sees(screen, /^Minute taker: Name removed/);
		await expectNoAxeViolations(screen.container);
	});

	it("comes into view when the address names it", async () => {
		const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
		history.replaceState(history.state, "", "#signatures");
		const { screen } = await panel({ view: SIGNED });
		await sees(screen, /^Anna Albers/);
		await expect.poll(() => scroll.mock.calls.length).toBe(1);
		await screen.unmount();
		// Nothing to show, so there is nothing to scroll to.
		const none = await panel({});
		await expect.poll(() => none.inputs("panel")).toHaveLength(1);
		expect(scroll).toHaveBeenCalledTimes(1);
		scroll.mockRestore();
	});

	it("is missing for a draft and for a protocol without signatures", async () => {
		const draft = await panel({ view: SIGNED }, {}, { status: "draft" });
		await lacks(draft.screen, "Signatures");
		expect(draft.inputs("panel")).toEqual([]);
		await draft.screen.unmount();
		const none = await panel({});
		await expect.poll(() => none.inputs("panel")).toHaveLength(1);
		await lacks(none.screen, "Signatures");
	});

	it("says when it could not load", async () => {
		const { screen } = await show(Panel, {
			protocolId: "p1",
			status: "published",
			canEdit: false,
		});
		await sees(screen, /could not be loaded/);
		await expectNoAxeViolations(screen.container);
	});

	it("lets an editor ask for signatures of an older protocol", async () => {
		let found: object = { mayRequest: true };
		const { screen, inputs } = await panel(
			{},
			{
				panel: () => ({ slug: "bd-1", mayRequest: false, ...found }),
				ask: () => {
					found = { view: VIEW };
					return { done: true };
				},
			},
		);
		await expectNoAxeViolations(screen.container);
		await button(screen, "Request signatures").click();
		await answer(screen, "Cancel").click();
		expect(inputs("ask")).toEqual([]);
		await button(screen, "Request signatures").click();
		await answer(screen, "Request signatures").click();
		await sees(screen, "This protocol is waiting for signatures.");
		expect(inputs("ask")).toEqual([{ protocolId: "p1" }]);
		await lacks(screen, "Request signatures");
	});

	it("says when signatures could not be requested", async () => {
		const { screen, answers } = await panel(
			{ mayRequest: true },
			{ ask: () => ({ done: false }) },
		);
		await button(screen, "Request signatures").click();
		await answer(screen, "Request signatures").click();
		await sees(screen, /^Signatures could not be requested/);
		answers["ask"] = () => {
			throw new Error("offline");
		};
		await button(screen, "Request signatures").click();
		await answer(screen, "Request signatures").click();
		await sees(screen, /^Signatures could not be requested/);
	});
});

describe("signing", () => {
	it("starts with the files and a new sign-in", async () => {
		await forEachPointer(async () => {
			const { screen } = await panel({
				view: {
					...VIEW,
					internalHash: INTERNAL_HASH,
					own: { roles: ["chair"], mayRead: true },
				},
			});
			await goesTo(
				screen,
				"Public version (PDF)",
				publishedPath("bd-1", "public"),
			);
			await goesTo(
				screen,
				"Complete version (PDF)",
				publishedPath("bd-1", "internal"),
			);
			await sees(screen, "Your signature covers both files.");
			const href = link(screen, "Sign in again")
				.element()
				.getAttribute("href")!;
			expect([...new URL(href, location.origin).searchParams.values()][0]).toBe(
				"/protocols/bd-1#signatures",
			);
			await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});

	it("needs the right to read everything that is signed", async () => {
		const { screen } = await panel({
			view: { ...VIEW, own: { roles: ["chair"], mayRead: false } },
		});
		await sees(screen, /you may not read the internal parts/);
		await lacks(screen, "Sign in again");
		await expectNoAxeViolations(screen.container);
	});

	it("waits for the approval", async () => {
		const { screen } = await panel({
			view: { ...VIEW, state: "waiting", own: OWN },
		});
		await sees(screen, /as soon as its minutes are approved/);
		await lacks(screen, "Your signature");
	});

	it("takes a signature with the keyboard, after a question", async () => {
		let view: ProtocolView = { ...VIEW, own: OWN };
		const { screen, inputs } = await panel(
			{},
			{
				panel: () => ({ slug: "bd-1", view, mayRequest: false }),
				sign: () => {
					view = {
						...VIEW,
						roles: [{ ...VIEW.roles[0]!, signature: BY_ANNA }, VIEW.roles[1]!],
					};
					return {};
				},
			},
		);
		await sees(screen, /^You confirmed who you are\. You can sign until 6:05/);
		await lacks(screen, "Your signature covers both files.");
		await lacks(screen, "Sign as");
		await button(screen, "Sign as Chair").click();
		await answer(screen, "Cancel").click();
		expect(inputs("sign")).toEqual([]);
		(button(screen, "Sign as Chair").element() as HTMLElement).focus();
		await userEvent.keyboard("{Enter}");
		await expect.element(screen.getByRole("dialog")).toBeVisible();
		await sees(screen, /You cannot take a signature back/);
		await answer(screen, "Sign as Chair").click();
		await sees(screen, "You have signed this protocol.");
		await sees(screen, /^Anna Albers/);
		expect(inputs("sign")).toEqual([{ requestId: "r1", roleId: "chair" }]);
		await expectNoAxeViolations(screen.container);
	});

	it("lets somebody with two roles choose one", async () => {
		await forEachPointer(async () => {
			const { screen, inputs } = await panel(
				{ view: { ...VIEW, own: { ...OWN, roles: ["chair", "writer"] } } },
				{ sign: () => ({ problem: "taken" }) },
			);
			await screen.getByLabelText("Sign as").selectOptions("Minute taker");
			await expectNoAxeViolations(screen.container);
			await button(screen, "Sign as Minute taker").click();
			await answer(screen, "Sign as Minute taker").click();
			await sees(screen, /Somebody else has signed for this role/);
			expect(inputs("sign")).toEqual([{ requestId: "r1", roleId: "writer" }]);
			await screen.unmount();
		});
	});

	it("says when it did not work", async () => {
		const { screen } = await panel({ view: { ...VIEW, own: OWN } });
		await button(screen, "Sign as Chair").click();
		await answer(screen, "Sign as Chair").click();
		await sees(screen, /That did not work/);
	});
});

describe("signing with a certificate", () => {
	const ADVANCED: ProtocolView = { ...VIEW, level: "advanced", own: OWN };
	const DATA = "AQID";
	const INPUT = { requestId: "r1", roleId: "chair" };
	const sign = async (screen: Screen) => {
		await button(screen, "Sign as Chair").click();
		await answer(screen, "Sign as Chair").click();
	};
	afterEach(() => vi.unstubAllGlobals());

	it("uses a key of the browser, and says what stays in the PDF", async () => {
		await forEachPointer(async () => {
			const { screen, inputs } = await panel(
				{ view: ADVANCED },
				{
					prepare: () => ({ attempt: { id: "a1", toSign: [DATA, DATA] } }),
					complete: () => ({}),
				},
			);
			await sees(screen, /^These are advanced electronic signatures/);
			await goesTo(screen, "Root certificate", ROOT_PATH);
			await button(screen, "Sign as Chair").click();
			await sees(screen, /Your name also stays in that PDF/);
			await expectNoAxeViolations(screen.container);
			await answer(screen, "Sign as Chair").click();
			await sees(screen, "You have signed this protocol.");
			const [prepared] = inputs("prepare") as { publicKey: string }[];
			expect(prepared).toMatchObject(INPUT);
			const [completed] = inputs("complete") as {
				attemptId: string;
				signatures: string[];
			}[];
			expect(completed!.attemptId).toBe("a1");
			expect(completed!.signatures).toHaveLength(2);
			const bytes = (text: string) =>
				Uint8Array.from(atob(text), (part) => part.charCodeAt(0));
			const algorithm = { name: "ECDSA", namedCurve: "P-256" };
			const key = await crypto.subtle.importKey(
				"spki",
				bytes(prepared!.publicKey),
				algorithm,
				false,
				["verify"],
			);
			for (const signature of completed!.signatures) {
				expect(
					await crypto.subtle.verify(
						{ name: "ECDSA", hash: "SHA-256" },
						key,
						bytes(signature),
						bytes(DATA),
					),
				).toBe(true);
			}
			await screen.unmount();
		});
	});

	it("tries again when others sign at the same moment, but not forever", async () => {
		const { screen, inputs } = await panel(
			{ view: ADVANCED },
			{
				prepare: () => ({ attempt: { id: "a1", toSign: [DATA] } }),
				complete: () => ({ problem: "moved" }),
			},
		);
		await sign(screen);
		await sees(screen, /changed at the same moment/);
		expect(inputs("complete")).toHaveLength(3);
		await expectNoAxeViolations(screen.container);
	});

	it("says why it is not possible", async () => {
		const refused = await panel(
			{ view: ADVANCED },
			{ prepare: () => ({ problem: "setup" }) },
		);
		await sign(refused.screen);
		await sees(refused.screen, /not possible at the moment/);
		await refused.screen.unmount();

		vi.stubGlobal("isSecureContext", false);
		const { screen, inputs } = await panel({ view: ADVANCED });
		await sign(screen);
		await sees(screen, /only over a secure connection/);
		expect(inputs("prepare")).toEqual([]);
	});
});

describe("the roles of a meeting type", () => {
	const STORED = {
		roles: [{ id: "chair", name: "Chair", groupId: "g1" }],
		level: "simple",
		certificates: { state: "missing" },
		needsApproval: true,
		remindDays: 7,
		groups: [
			{ id: "g1", name: "Chairs" },
			{ id: "g2", name: "Writers" },
		],
		approvals: true,
	};
	async function form(stored: object = {}, answers: Answers = {}) {
		let save: (() => Promise<boolean>) | undefined;
		const shown = await show(
			TypeSettings,
			{
				typeId: "board",
				registerSave: (run: () => Promise<boolean>) => {
					save = run;
					return () => undefined;
				},
			},
			{
				typeSettings: () => ({ ...structuredClone(STORED), ...stored }),
				saveTypeSettings: () => ({}),
				...answers,
			},
		);
		return { ...shown, save: () => save!(), canSave: () => save !== undefined };
	}

	it("can be added, changed and removed", async () => {
		await forEachPointer(async () => {
			const { screen, save, inputs } = await form();
			await expect
				.element(field(screen, "Name of role 1"))
				.toHaveValue("Chair");
			await sees(screen, /^Everybody who may read a published protocol/);
			await button(screen, "Add role").click();
			await expect.element(field(screen, "Name of role 2")).toHaveFocus();
			await userEvent.keyboard("Minute taker");
			await field(screen, "Who may sign for role 2").selectOptions("Writers");
			await field(screen, "Level of the signatures").selectOptions(
				"Simple electronic signature",
			);
			await screen.getByLabelText(/only once the minutes are approved/).click();
			await field(screen, "Days until the reminder").fill("14");
			await expectNoAxeViolations(screen.container);
			expect(await save()).toBe(true);
			await sees(screen, "The signatures were saved.");
			expect(inputs("saveTypeSettings")).toEqual([
				{
					typeId: "board",
					roles: [
						STORED.roles[0],
						{
							id: expect.any(String),
							name: "Minute taker",
							groupId: "g2",
						},
					],
					level: "simple",
					needsApproval: false,
					remindDays: 14,
				},
			]);
			await button(screen, "Remove role 2").click();
			await expect.element(button(screen, "Add role")).toHaveFocus();
			await button(screen, "Remove role 1").click();
			await lacks(screen, "Days until the reminder");
			await screen.unmount();
		});
	});

	it("can use certificates once the operator has set them up", async () => {
		const level = (screen: Screen) => field(screen, "Level of the signatures");
		const ADVANCED = "Advanced electronic signature (certificate)";
		const option = (screen: Screen) =>
			screen.getByRole("option", { name: ADVANCED });
		for (const [state, text] of [
			["missing", /are not set up on this Tingbok/],
			["broken", /SIGNATURES_CA cannot be used/],
			["expired", /SIGNATURES_CA are not valid now/],
		] as const) {
			const { screen } = await form({ certificates: { state } });
			await sees(screen, text);
			await expect.element(option(screen)).toBeDisabled();
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		}
		// A meeting type that has the level keeps it.
		const kept = await form({
			level: "advanced",
			certificates: { state: "expired" },
		});
		await expect.element(level(kept.screen)).toHaveValue("advanced");
		await expect.element(option(kept.screen)).toBeEnabled();
		await kept.screen.unmount();

		const { screen, save, inputs } = await form({
			certificates: { state: "ready", until: "2031-05-06" },
		});
		await expect.element(level(screen)).toHaveValue("simple");
		await lacks(screen, /^The issuing certificate/);
		await level(screen).selectOptions(ADVANCED);
		await sees(screen, /^The issuing certificate is valid until May 6, 2031/);
		expect(await save()).toBe(true);
		expect(inputs("saveTypeSettings")).toMatchObject([{ level: "advanced" }]);
	});

	it("say why they were not saved", async () => {
		const { screen, save, answers } = await form(
			{},
			{ saveTypeSettings: () => ({ problem: "names" }) },
		);
		await expect.element(field(screen, "Name of role 1")).toBeVisible();
		expect(await save()).toBe(false);
		await sees(screen, /every role needs a name of its own/);
		await expectNoAxeViolations(screen.container);
		delete answers["saveTypeSettings"];
		expect(await save()).toBe(false);
		await sees(screen, /could not be saved/);
	});

	it("need a people group", async () => {
		const { screen } = await form({ roles: [], groups: [] });
		await sees(screen, /^There are no people groups yet/);
		await lacks(screen, "Add role");
		await expectNoAxeViolations(screen.container);
	});

	it("have an upper limit, and no approval in an app without approvals", async () => {
		const roles = Array.from({ length: ROLES_MAX }, (_, index) => ({
			...STORED.roles[0],
			id: `r${index}`,
			name: `Role ${index}`,
		}));
		const { screen } = await form({ roles, approvals: false });
		await expect
			.element(field(screen, `Name of role ${ROLES_MAX}`))
			.toHaveAttribute("maxlength", String(NAME_MAX));
		await lacks(screen, "Add role");
		await lacks(screen, /only once the minutes are approved/);
	});

	it("are not saved before they have loaded", async () => {
		let arrive!: (stored: unknown) => void;
		const loading = await form(
			{},
			{ typeSettings: () => new Promise((resolve) => (arrive = resolve)) },
		);
		await sees(loading.screen, "Loading the signatures …");
		expect(loading.canSave()).toBe(false);
		arrive(structuredClone(STORED));
		await expect.poll(loading.canSave).toBe(true);
		await loading.screen.unmount();
		const failed = await form(
			{},
			{
				typeSettings: () => {
					throw new Error("offline");
				},
			},
		);
		await sees(failed.screen, /could not be loaded/);
		expect(failed.canSave()).toBe(false);
	});
});
