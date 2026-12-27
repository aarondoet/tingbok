import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { defineClient } from "@tingbok/plugin-sdk";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import peopleClient from "../people/client.ts";
import client from "./client.ts";
import MotionCard from "./MotionCard.svelte";
import PrintMotion from "./PrintMotion.svelte";
import { anna, cardDto } from "./testing.ts";
import type { CardDto } from "./actions.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

vi.mock("../people/i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("../people/messages/en.json");
	return englishSamples(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const props = {
	protocolId: "p-1",
	body: "Buy a shed",
	attributes: { id: "M-4", votes: "2/1/0" },
};

const mount = (
	answers: Record<string, (input: unknown) => unknown>,
	over: Record<string, unknown> = {},
	people = true,
) =>
	mountPluginComponent({
		pluginId: "builtin:motions",
		entry: client,
		target: MotionCard,
		props: { ...props, ...over },
		answers,
		enabled: people
			? [{ pluginId: "builtin:people", entry: peopleClient }]
			: [],
	});

const full = cardDto({
	votes: "2/1/0",
	tally: { for: 2, against: 1, abstain: 0 },
	category: { key: "simple", label: "Simple majority", isDefault: true },
	proposers: [anna, { written: "Stranger" }],
	outcome: { status: "accepted", yes: 2 },
	majorityPlaceholder: true,
	proposerGroup: "G-1",
});

describe("the motion card", () => {
	it("shows the vote, the category and the proposers, and applies the proposed outcome", async () => {
		const { screen, call } = await mount({
			card: () => full,
			apply: () => ({ changed: true }),
		});
		await expect
			.element(screen.getByRole("link", { name: "Motion M-4" }))
			.toHaveAttribute("href", "/x/builtin/motions/M-4");
		await expect.element(screen.getByText("Undecided").first()).toBeVisible();
		await expect.element(screen.getByText("Anna").first()).toBeVisible();
		await expect.element(screen.getByText("Stranger").first()).toBeVisible();
		await expect
			.element(screen.getByText("Category: Simple majority (default)"))
			.toBeVisible();
		await expect
			.element(screen.getByText("2 for, 1 against, 0 abstained"))
			.toBeVisible();
		await expect
			.element(screen.getByText("Proposed outcome: Accepted"))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		await screen.getByRole("button", { name: "Apply" }).click();
		await settle();
		expect(call).toHaveBeenCalledWith("builtin:motions", "apply", {
			protocolId: "p-1",
			id: "M-4",
		});
		expect(call.mock.lastCall![1]).toBe("card");
	});

	it("records only what was changed", async () => {
		const { screen, call } = await mount({
			card: () => full,
			record: () => ({ changed: true }),
			pickPeople: () => ({ people: [], groups: [] }),
		});
		await screen.getByText("Record vote").click();
		await screen.getByRole("textbox", { name: "For" }).fill("M");
		await screen.getByRole("textbox", { name: "Against" }).fill("1");
		await screen.getByRole("textbox", { name: "Abstained" }).fill("0");
		await screen
			.getByRole("combobox", { name: "Status" })
			.selectOptions("accepted");
		await screen.getByRole("button", { name: "Save vote" }).click();
		await settle();
		expect(call.mock.calls.find((entry) => entry[1] === "record")![2]).toEqual({
			protocolId: "p-1",
			id: "M-4",
			votes: "M/1/0",
			status: "accepted",
		});
	});

	it("shows the votes by weight and warns below a presumed quorum", async () => {
		const { screen } = await mount({
			card: () => ({
				...full,
				weightedTally: { for: 120, against: 30, abstain: 10 },
				outcome: { status: "accepted", yes: 2, belowQuorum: true },
				weighted: true,
				castingVote: true,
			}),
		});
		await expect
			.element(screen.getByText(/By vote weight: .*120 for, 30 against/))
			.toBeVisible();
		await expect.element(screen.getByText(/Not quorate\./)).toBeVisible();
		await screen.getByText("Record vote").click();
		await expect
			.element(screen.getByRole("textbox", { name: "Votes by weight" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("records the time, the votes by weight and the casting vote, and removes emptied ones", async () => {
		const { screen, call } = await mount({
			card: () => ({ ...full, weighted: true, castingVote: true }),
			record: () => ({ changed: true }),
			pickPeople: () => ({ people: [], groups: [] }),
		});
		await screen.getByText("Record vote").click();
		await screen
			.getByRole("textbox", { name: "Time of the vote" })
			.fill("19:05");
		await screen
			.getByRole("textbox", { name: "Votes by weight" })
			.fill("120/30/10");
		await screen
			.getByRole("combobox", { name: "Chair's casting vote" })
			.selectOptions("for");
		await screen.getByRole("button", { name: "Save vote" }).click();
		await settle();
		expect(call.mock.calls.find((entry) => entry[1] === "record")![2]).toEqual({
			protocolId: "p-1",
			id: "M-4",
			time: "19:05",
			weightedVotes: "120/30/10",
			casting: "for",
		});
	});

	it("removes an emptied time, votes by weight and casting vote", async () => {
		const { screen, call } = await mount({
			card: () => ({
				...full,
				time: "19:05",
				weightedVotes: "120/30/10",
				casting: "against",
			}),
			record: () => ({ changed: true }),
			pickPeople: () => ({ people: [], groups: [] }),
		});
		await screen.getByText("Record vote").click();
		// The fields stay while they hold a value, even where the category no longer reads it.
		await screen.getByRole("textbox", { name: "Time of the vote" }).fill("");
		await screen.getByRole("textbox", { name: "Votes by weight" }).fill("");
		await screen
			.getByRole("combobox", { name: "Chair's casting vote" })
			.selectOptions("");
		await screen.getByRole("button", { name: "Save vote" }).click();
		await settle();
		expect(call.mock.calls.find((entry) => entry[1] === "record")![2]).toEqual({
			protocolId: "p-1",
			id: "M-4",
			time: null,
			weightedVotes: null,
			casting: null,
		});
	});

	it("sends the proposers that are left after one was removed", async () => {
		const { screen, call } = await mount({
			card: () => ({ ...full, votes: undefined, tally: undefined }),
			record: () => ({ changed: true }),
			pickPeople: () => ({ people: [], groups: [] }),
		});
		await screen.getByText("Record vote").click();
		await screen.getByRole("button", { name: /Stranger/ }).click();
		await screen.getByRole("button", { name: "Save vote" }).click();
		await settle();
		expect(call.mock.calls.find((entry) => entry[1] === "record")![2]).toEqual({
			protocolId: "p-1",
			id: "M-4",
			proposers: ["person:P-1"],
		});
	});

	it("counts the voters of a list and says why there is no outcome", async () => {
		const { screen } = await mount({
			card: () =>
				cardDto({
					votes: { for: ["anna"] },
					tally: { for: 1, against: 0, abstain: 0 },
					outcome: { status: undefined, reason: "quorum" },
				}),
		});
		await expect
			.element(screen.getByText("No outcome: not quorate."))
			.toBeVisible();
		await screen.getByText("Record vote").click();
		await expect
			.element(screen.getByRole("textbox", { name: "For" }))
			.toHaveValue("1");
	});

	it("offers no writing for a locked protocol and asks to enable people", async () => {
		const { screen } = await mount(
			{
				card: () =>
					cardDto({
						...full,
						people: false,
						locked: true,
						status: "declined",
						votes: "M/0/0",
						tally: undefined,
					}),
			},
			{},
			false,
		);
		await expect.element(screen.getByText("Declined")).toBeVisible();
		await expect
			.element(screen.getByText(/Enable builtin:people/))
			.toBeVisible();
		await expect
			.element(screen.getByText("The majority for, 0 against, 0 abstained"))
			.toBeVisible();
		expect(screen.getByText("Record vote").query()).toBeNull();
		expect(screen.getByRole("button").query()).toBeNull();
		await expectNoAxeViolations(screen.container);
	});

	it("says that a new motion gets its number later", async () => {
		const { screen } = await mount(
			{ card: () => cardDto() },
			{ attributes: {}, body: " " },
		);
		await expect.element(screen.getByText("New motion")).toBeVisible();
		await expect
			.element(screen.getByText(/gets its number when/))
			.toBeVisible();
	});

	it("says when it cannot load or write", async () => {
		const failing = await mount({
			card: () => {
				throw new Error("no");
			},
		});
		await expect
			.element(failing.screen.getByText("This could not be loaded."))
			.toBeVisible();
		await failing.screen.unmount();

		const { screen } = await mount({
			card: () => full,
			apply: () => {
				throw new Error("no");
			},
		});
		await screen.getByRole("button", { name: "Apply" }).click();
		await expect
			.element(screen.getByText(/could not be changed/))
			.toBeVisible();
		await userEvent.tab();
	});
});

describe("the rationale of a decision on the card", () => {
	const save = async (
		found: Partial<CardDto>,
		fill: (screen: Awaited<ReturnType<typeof mount>>["screen"]) => unknown,
	) => {
		const { screen, call } = await mount({
			card: () => ({ ...full, ...found }),
			record: () => ({ changed: true }),
			pickPeople: () => ({ people: [], groups: [] }),
		});
		await screen.getByText("Record vote").click();
		await fill(screen);
		await screen.getByRole("button", { name: "Save vote" }).click();
		await settle();
		const sent = call.mock.calls.find((entry) => entry[1] === "record")![2];
		await screen.unmount();
		return sent;
	};
	const reason = (screen: Awaited<ReturnType<typeof mount>>["screen"]) =>
		screen.getByRole("textbox", { name: "Reason" });
	const status = (screen: Awaited<ReturnType<typeof mount>>["screen"]) =>
		screen.getByRole("combobox", { name: "Status" });
	const block = { protocolId: "p-1", id: "M-4" };

	it("is shown, and can be changed or removed without the status", async () => {
		const decided = {
			status: "accepted",
			rationale: "Two thirds were not needed.",
		} as const;
		const { screen } = await mount({ card: () => ({ ...full, ...decided }) });
		await expect
			.element(screen.getByText(/Two thirds were not needed\./))
			.toBeVisible();
		await screen.getByText("Record vote").click();
		await expect.element(reason(screen)).toHaveValue(decided.rationale);
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		await screen.unmount();
		await expect(
			save(decided, (page) => reason(page).fill("The chair decided.")),
		).resolves.toEqual({ ...block, rationale: "The chair decided." });
		await expect(
			save(decided, (page) => reason(page).fill(" ")),
		).resolves.toEqual({ ...block, rationale: null });
	});

	it("goes with its status: another one takes what the field says, an open motion has none", async () => {
		const decided = {
			status: "accepted",
			rationale: "By a majority.",
		} as const;
		await expect(
			save(decided, (page) => status(page).selectOptions("declined")),
		).resolves.toEqual({
			...block,
			status: "declined",
			rationale: "By a majority.",
		});
		await expect(
			save(decided, async (page) => {
				await status(page).selectOptions("open");
				await expect.element(reason(page)).not.toBeInTheDocument();
			}),
		).resolves.toEqual({ ...block, status: "open" });
	});
});

describe("what other plugins say on the card", () => {
	const undecided = { ...full, status: undefined };

	it("proposes the outcome of their rule with its reason", async () => {
		const { screen } = await mount({
			card: () => ({
				...undecided,
				outcome: {
					custom: true,
					status: "declined",
					note: "Not a majority of both chambers.",
				},
			}),
		});
		await expect
			.element(screen.getByText("Proposed outcome: Declined"))
			.toBeVisible();
		await expect
			.element(screen.getByText(/Not a majority of both chambers\./))
			.toBeVisible();
	});

	it.each([
		[
			"The second reading is missing.",
			{ note: "The second reading is missing." },
		],
		[en.outcome_open, {}],
	])("says %s where the rule has no outcome", async (text, over) => {
		const { screen } = await mount({
			card: () => ({ ...undecided, outcome: { custom: true, ...over } }),
		});
		await expect.element(screen.getByText(text)).toBeVisible();
		expect(screen.getByRole("button", { name: "Apply" }).query()).toBeNull();
	});

	it("shows their reason against a decision", async () => {
		const { screen } = await mount({
			card: () => full,
			apply: () => {
				throw Object.assign(new Error("refused"), {
					body: {
						code: "action-refused",
						message: "The budget is not approved.",
					},
				});
			},
		});
		await screen.getByRole("button", { name: "Apply" }).click();
		await expect
			.element(screen.getByText("The budget is not approved."))
			.toBeVisible();
	});

	it("has a place for them, also before the motion has its number", async () => {
		const others = [
			{
				pluginId: "example:extension",
				entry: defineClient(({ ui }) => {
					ui.slot("builtin:motions/motion.card", PropsProbe);
				}),
			},
		];
		const shown = async (attributes: Record<string, unknown>, text: string) => {
			const { screen } = await mountPluginComponent({
				pluginId: "builtin:motions",
				entry: client,
				target: MotionCard,
				props: { ...props, attributes },
				answers: { card: () => full },
				enabled: others,
			});
			await expect.element(screen.getByText(text)).toBeVisible();
			await screen.unmount();
		};
		await shown({ id: "M-4" }, '{"protocolId":"p-1","motionId":"M-4"}');
		await shown({}, '{"protocolId":"p-1"}');
	});
});

describe("the motion card while its block changes", () => {
	it.each(["answer", "failure"])(
		"ignores the %s of a request that was overtaken",
		async (kind) => {
			let settleFirst!: () => void;
			const first = new Promise((resolve, reject) => {
				settleFirst = () =>
					kind === "answer"
						? resolve(cardDto({ status: "declined" }))
						: reject(new Error("no"));
			});
			let asked = 0;
			const { screen } = await mount({
				card: () => (++asked === 1 ? first : cardDto({ status: "accepted" })),
			});
			await screen.rerender({
				props: {
					props: { ...props, attributes: { id: "M-4", votes: "3/0/0" } },
				},
			});
			await expect.element(screen.getByText("Accepted").first()).toBeVisible();
			settleFirst();
			await settle();
			// The badge beside the title still shows the newer answer.
			expect(
				screen.container.querySelector("section > p span")?.textContent?.trim(),
			).toBe("Accepted");
			expect(screen.getByText("This could not be loaded.").query()).toBeNull();
		},
	);

	it("proposes without offering to apply before the motion has a number", async () => {
		const { screen } = await mount(
			{ card: () => full },
			{ attributes: { votes: "2/1/0" } },
		);
		await expect
			.element(screen.getByText("Proposed outcome: Accepted"))
			.toBeVisible();
		expect(screen.getByRole("button", { name: "Apply" }).query()).toBeNull();
	});

	it("records without a picker while the registry is not there", async () => {
		const { screen } = await mount({
			card: () => cardDto({ people: false }),
		});
		await screen.getByText("Record vote").click();
		await expect
			.element(screen.getByRole("button", { name: "Save vote" }))
			.toBeVisible();
		expect(
			screen.getByRole("combobox", { name: "Proposed by" }).query(),
		).toBeNull();
	});
});

describe("printing a motion", () => {
	const print = (answers: Record<string, (input: unknown) => unknown>) =>
		mountPluginComponent({
			pluginId: "builtin:motions",
			entry: client,
			target: PrintMotion,
			props: { protocolId: "p-1", attributes: { id: "M-4" } },
			answers,
		});

	it("offers nothing for a number that is not a motion's", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:motions",
			entry: client,
			target: PrintMotion,
			props: { protocolId: "p-1", attributes: { id: "T-4" } },
			answers: { printable: () => ({ printable: true }) },
		});
		await settle();
		expect(screen.getByRole("button").query()).toBeNull();
	});

	it("sends the sheet to the printer", async () => {
		const { screen, call } = await print({
			printable: () => ({ printable: true }),
			print: () => ({ queued: true }),
		});
		await screen
			.getByRole("button", { name: "Print decision sheet M-4" })
			.click();
		await expect
			.element(screen.getByText("The sheet was sent to the printer."))
			.toBeVisible();
		expect(call).toHaveBeenLastCalledWith("builtin:motions", "print", {
			protocolId: "p-1",
			id: "M-4",
		});
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
	});

	it.each([
		["refuses", () => ({ queued: false })],
		[
			"fails",
			() => {
				throw new Error("no");
			},
		],
	])("says when the printer %s", async (_name, answer) => {
		const { screen } = await print({
			printable: () => ({ printable: true }),
			print: answer,
		});
		await screen.getByRole("button").click();
		await expect
			.element(screen.getByText("The sheet could not be printed."))
			.toBeVisible();
	});

	it.each([
		["may not print", () => ({ printable: false })],
		[
			"cannot be asked",
			() => {
				throw new Error("no");
			},
		],
	])("offers nothing when the person %s", async (_name, answer) => {
		const { screen } = await print({ printable: answer });
		await settle();
		expect(screen.getByRole("button").query()).toBeNull();
	});
});
