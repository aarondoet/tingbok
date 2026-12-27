import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import { adding } from "../../../../tests/helpers/plugin-client/adding.ts";
import client from "./client.ts";
import ApprovalPanel from "./ApprovalPanel.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: messages } = await import("./messages/en.json");
	const texts = Object.fromEntries(
		Object.entries(messages).map(([key, value]) => [
			key,
			typeof value === "string" ? value : value.message,
		]),
	);
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

type Approval = Record<string, unknown> & { state: string };

const baseForm = {
	published: true,
	minDate: "2027-01-05",
	approval: { state: "unapproved" } as Approval,
	protocols: [
		{ protocolId: "p-next", date: "2027-02-02" },
		{ protocolId: "p-later", date: "2027-03-02", title: "Spring meeting" },
	],
	motions: [{ motionId: "M-7", createdOn: "2027-02-02" }],
};

/** Renders the panel with fake actions: `approvalForm` answers `form`, `setApproval` answers through `set`. */
async function show(
	options: {
		form?: () => Promise<unknown>;
		set?: (input: Record<string, unknown>) => Promise<unknown>;
		props?: Record<string, unknown>;
		others?: unknown[];
	} = {},
) {
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			if (action === "approvalForm") {
				return (options.form ?? (async () => baseForm))();
			}
			if (action === "setApproval") {
				return (options.set ?? (async () => ({ state: "unapproved" })))(
					input as Record<string, unknown>,
				);
			}
			throw new Error(`unexpected ${action}`);
		},
	);
	const runtime = new ClientRuntime(
		[
			{
				id: "builtin:meetings",
				version: "0.8.0",
				manifest: { id: "builtin:meetings", version: "0.8.0" } as never,
				entry: client as never,
			},
			...(options.others ?? []),
		] as never,
		call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime: runtime as never,
			scope: "builtin:meetings",
			target: ApprovalPanel as never,
			props: {
				protocolId: "p-minutes",
				status: "published",
				canEdit: true,
				...options.props,
			},
		},
	});
	return { call, screen };
}

const setCalls = (call: ReturnType<typeof vi.fn>) =>
	call.mock.calls
		.filter(([, action]) => action === "setApproval")
		.map(([, , input]) => input);

describe("ApprovalPanel", () => {
	it("shows nothing to a reader who may not edit, nor below a protocol that is not published", async () => {
		const reader = await show({ props: { canEdit: false } });
		expect(reader.screen.container.querySelector("section")).toBeNull();
		const draft = await show({ props: { status: "draft" } });
		expect(draft.screen.container.querySelector("section")).toBeNull();
		expect(reader.call).not.toHaveBeenCalled();
		expect(draft.call).not.toHaveBeenCalled();
	});

	it("shows the approval with its choices, accessible with mouse and touch", async () => {
		const { screen } = await show();
		await expect
			.element(screen.getByRole("heading", { name: "Approval of the minutes" }))
			.toBeVisible();
		await expect.element(screen.getByText("Not approved yet.")).toBeVisible();
		await expect
			.element(screen.getByRole("radio", { name: "Not approved" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("radio", { name: "By an approval motion" }))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
	});

	it("says why an accepted motion did not approve, until the approval is set again", async () => {
		const { screen } = await show({
			form: async () => ({
				...baseForm,
				approval: { state: "unapproved", motionId: "M-7" },
				refusal: "The list of attendees is missing.",
			}),
			set: async () => ({ state: "circulation", stale: false }),
		});
		const reason = screen.getByText(
			"The motion was accepted, but the minutes are not approved: The list of attendees is missing.",
		);
		await expect.element(reason).toBeVisible();
		await expectNoAxeViolations(screen.container);
		await screen.getByRole("radio", { name: "By circulation" }).click();
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect.element(reason).not.toBeInTheDocument();
	});

	it("ends with what other plugins add", async () => {
		const { screen } = await show({
			others: [adding("builtin:meetings/approval.panel")],
		});
		await expect
			.element(
				screen.getByText('{"protocolId":"p-minutes","state":"unapproved"}'),
			)
			.toBeVisible();
	});

	it("approves at a meeting with a date and the protocol of that meeting", async () => {
		const { call, screen } = await show({
			set: async (input) => ({
				state: "approved",
				date: input.date,
				approvingProtocolId: input.approvingProtocolId,
				stale: false,
			}),
		});
		await screen.getByRole("radio", { name: "At a meeting" }).click();
		await screen
			.getByRole("textbox", { name: /Date of the approval/ })
			.fill("2027-03-02");
		await userEvent.tab();
		await screen
			.getByRole("combobox", { name: /Protocol of that meeting/ })
			.selectOptions("Spring meeting (2027-03-02)");
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("The approval was saved."))
			.toBeVisible();
		expect(setCalls(call)).toEqual([
			{
				protocolId: "p-minutes",
				kind: "meeting",
				date: "2027-03-02",
				approvingProtocolId: "p-later",
			},
		]);
		await expect
			.element(screen.getByText("Approved on 2027-03-02."))
			.toBeVisible();
	});

	it("keeps an approval at a meeting without a protocol", async () => {
		const { call, screen } = await show({
			form: async () => ({
				...baseForm,
				approval: { state: "approved", date: "2027-02-02", stale: false },
			}),
			set: async () => ({
				state: "approved",
				date: "2027-02-02",
				stale: false,
			}),
		});
		await expect
			.element(screen.getByRole("radio", { name: "At a meeting" }))
			.toBeChecked();
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("The approval was saved."))
			.toBeVisible();
		expect(setCalls(call)).toEqual([
			{ protocolId: "p-minutes", kind: "meeting", date: "2027-02-02" },
		]);
	});

	it("asks for the date of an approval at a meeting", async () => {
		const { call, screen } = await show();
		await screen.getByRole("radio", { name: "At a meeting" }).click();
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("Fill in the required field first."))
			.toBeVisible();
		expect(setCalls(call)).toEqual([]);
	});

	it("approves by circulation, with a reference or without one", async () => {
		const { call, screen } = await show({
			set: async (input) => ({
				state: "circulation",
				...(input.reference === undefined
					? {}
					: { reference: input.reference }),
				stale: false,
			}),
		});
		await screen.getByRole("radio", { name: "By circulation" }).click();
		const field = screen.getByRole("textbox", { name: /Reference/ });
		await field.fill("Mail vote of 3 March");
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(
				screen.getByText("Approved by circulation (Mail vote of 3 March)."),
			)
			.toBeVisible();
		await field.fill("  ");
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("Approved by circulation."))
			.toBeVisible();
		expect(setCalls(call)).toEqual([
			{
				protocolId: "p-minutes",
				kind: "circulation",
				reference: "Mail vote of 3 March",
			},
			{ protocolId: "p-minutes", kind: "circulation" },
		]);
	});

	it("links an approval motion, which needs a choice", async () => {
		const { call, screen } = await show({
			set: async () => ({ state: "unapproved", motionId: "M-7" }),
		});
		await screen.getByRole("radio", { name: "By an approval motion" }).click();
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("Fill in the required field first."))
			.toBeVisible();
		await screen
			.getByRole("combobox", { name: /Approval motion/ })
			.selectOptions("M-7 (raised on 2027-02-02)");
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(
				screen.getByText(
					"Not approved yet: it counts as approved once motion M-7 is accepted.",
				),
			)
			.toBeVisible();
		expect(setCalls(call)).toEqual([
			{ protocolId: "p-minutes", kind: "motion", motionId: "M-7" },
		]);
	});

	it("clears the approval once it is confirmed", async () => {
		const { call, screen } = await show({
			form: async () => ({
				...baseForm,
				approval: { state: "circulation", stale: false },
			}),
		});
		await screen.getByRole("radio", { name: "Not approved" }).click();
		await screen.getByRole("button", { name: "Save approval" }).click();
		const dialog = screen.getByRole("dialog");
		await expect
			.element(dialog.getByText("Clear the approval?"))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
		expect(setCalls(call)).toEqual([]);
		await dialog.getByRole("button", { name: "Clear approval" }).click();
		await expect.element(screen.getByText("Not approved yet.")).toBeVisible();
		expect(setCalls(call)).toEqual([{ protocolId: "p-minutes", kind: "none" }]);
	});

	it("keeps a linked motion when clearing it is cancelled", async () => {
		const { call, screen } = await show({
			form: async () => ({
				...baseForm,
				approval: { state: "unapproved", motionId: "M-7", stale: false },
			}),
		});
		await screen.getByRole("radio", { name: "Not approved" }).click();
		await screen.getByRole("button", { name: "Save approval" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		expect(setCalls(call)).toEqual([]);
		await expect
			.element(screen.getByText(/once motion M-7 is accepted/))
			.toBeVisible();
	});

	it("shows an approval that follows a motion and one that went stale", async () => {
		const { screen } = await show({
			form: async () => ({
				...baseForm,
				approval: {
					state: "approved",
					date: "2027-02-02",
					motionId: "M-7",
					stale: true,
				},
			}),
		});
		await expect
			.element(
				screen.getByText("Approved on 2027-02-02, following motion M-7."),
			)
			.toBeVisible();
		await expect
			.element(screen.getByText(/published again with another text/))
			.toBeVisible();
		await expect
			.element(screen.getByRole("radio", { name: "By an approval motion" }))
			.toBeChecked();
	});

	it("keeps a linked motion when the motions plugin no longer offers any", async () => {
		const { screen } = await show({
			form: async () => {
				return {
					published: true,
					minDate: baseForm.minDate,
					protocols: baseForm.protocols,
					approval: { state: "unapproved", motionId: "M-7" },
				};
			},
		});
		await expect
			.element(screen.getByText(/once motion M-7 is accepted/))
			.toBeVisible();
		expect(
			screen.container.querySelectorAll('input[value="motion"]'),
		).toHaveLength(0);
		await expect
			.element(screen.getByRole("combobox", { name: /Approval motion/ }))
			.toBeVisible();
	});

	it("shows the server's reason for a refusal and a generic text for any other failure", async () => {
		let answer: () => Promise<unknown> = async () => {
			throw refusal("The approval cannot be earlier than the meeting.");
		};
		const { screen } = await show({ set: () => answer() });
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(
				screen.getByText("The approval cannot be earlier than the meeting."),
			)
			.toBeVisible();
		answer = async () => {
			throw new Error("network");
		};
		await screen.getByRole("button", { name: "Save approval" }).click();
		await expect
			.element(screen.getByText("The approval could not be saved."))
			.toBeVisible();
	});

	it("says when the approval could not be loaded", async () => {
		const { screen } = await show({
			form: async () => {
				throw new Error("down");
			},
		});
		await expect
			.element(screen.getByText("The approval could not be loaded."))
			.toBeVisible();
	});
});
