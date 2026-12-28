import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it, vi } from "vitest";
import {
	announce,
	type AnnounceDeps,
	announceRule,
	assignmentNews,
	decisionNews,
} from "./announce.ts";
import type { Channel } from "./schema.ts";
import { sayPublished } from "./text.ts";
import type { Subscription } from "./types.ts";

const channelOf = (id: string, locale = "en"): Channel => ({
	id,
	name: id,
	kind: "slack",
	address: "sealed",
	tag: "",
	locale,
});

function setup({
	date = "2027-01-05",
	subscriptions = [{ channel: "a", events: ["published"] }] as Subscription[],
	known = [channelOf("a"), channelOf("b", "de")],
	gone = false,
	typeGone = false,
} = {}) {
	const queue = vi.fn<AnnounceDeps["queue"]>(async () => undefined);
	const deps = {
		protocols: {
			get: async () =>
				gone
					? undefined
					: {
							id: "p",
							slug: "bd-1",
							typeId: "t",
							date: date.includes("T")
								? Temporal.PlainDateTime.from(date)
								: Temporal.PlainDate.from(date),
						},
			getType: async () => (typeGone ? undefined : { id: "t", name: "Board" }),
		},
		timeZone: async () => "Pacific/Kiritimati",
		// Already the 5th of February in the zone, UTC+14.
		now: () => Temporal.Instant.from("2027-02-04T11:00:00Z"),
		baseUrl: "https://t.example.org",
		subscriptions: async () => subscriptions,
		channels: async (ids: readonly string[]) =>
			known.filter(({ id }) => ids.includes(id)),
		queue,
	} as unknown as AnnounceDeps;
	const publish = () =>
		announce(deps, {
			event: "published",
			occasionKey: "event-1",
			protocolId: "p",
			say: sayPublished,
		});
	return { deps, queue, publish };
}

describe("announcing something about a protocol", () => {
	it("writes to every channel that wants it, each in its language", async () => {
		const { queue, publish } = setup({
			date: "2027-02-01T18:30",
			subscriptions: [
				{ channel: "a", events: ["published", "approved"] },
				{ channel: "b", events: ["published"] },
				{ channel: "removed", events: ["published"] },
			],
		});
		await publish();
		expect(queue).toHaveBeenCalledOnce();
		const [key, messages] = queue.mock.calls[0]!;
		expect(key).toBe("event-1");
		expect(messages).toEqual([
			{
				channelId: "a",
				occasion: "published",
				locale: "en",
				text: "Board, February 1, 2027 at 6:30 PM: The protocol has been published.\nhttps://t.example.org/protocols/bd-1",
				protocolId: "p",
				typeId: "t",
			},
			expect.objectContaining({
				channelId: "b",
				locale: "de",
				text: expect.stringContaining("Das Protokoll wurde veröffentlicht."),
			}),
		]);
	});

	it("stays quiet when no channel wants it, or the protocol or its type is gone", async () => {
		for (const options of [
			{ subscriptions: [] },
			{ subscriptions: [{ channel: "a", events: ["approved" as const] }] },
			{ gone: true },
			{ typeGone: true },
		]) {
			const { queue, publish } = setup({ date: "2027-02-01", ...options });
			await publish();
			expect(queue).not.toHaveBeenCalled();
		}
	});

	it("stays quiet about a meeting of more than 30 days ago, in the zone of the meeting", async () => {
		const last = setup({ date: "2027-01-06" });
		await last.publish();
		expect(last.queue).toHaveBeenCalledOnce();
		for (const date of ["2027-01-05", "2027-01-05T23:59", "2019-03-01"]) {
			const { queue, publish } = setup({ date });
			await publish();
			expect(queue, date).not.toHaveBeenCalled();
		}
	});

	it("posts what a rule says whatever the age of the meeting", async () => {
		const { deps, queue } = setup({ date: "2019-03-01" });
		const run = {
			ruleRunId: "run-1",
			protocolId: "p",
			channel: "b",
			say: sayPublished,
		};
		await announceRule(deps, run);
		expect(queue).toHaveBeenCalledWith("rule:run-1", [
			expect.objectContaining({ channelId: "b", occasion: "rule" }),
		]);
		const gone = setup({ gone: true });
		await announceRule(gone.deps, run);
		expect(gone.queue).not.toHaveBeenCalled();
	});
});

describe("a decided motion", () => {
	type Shown = { motionId: string; body: string; status?: "accepted" };
	const motionsWith = (texts: Record<string, Shown[]>) => ({
		get: async () => ({ protocolIds: Object.keys(texts) }) as never,
		motionsIn: async (id: string) => texts[id] as never,
	});
	const decided = { motionId: "M-1", status: "accepted" as const };
	const accepted = (body: string): Shown => ({
		motionId: "M-1",
		body,
		status: "accepted",
	});
	const saying = async (texts: Record<string, Shown[]>) => {
		const news = await decisionNews(motionsWith(texts), decided);
		return (
			news && [news.protocolId, news.say("Board", { locale: "en" })].join("|")
		);
	};

	it("is told from the latest protocol that shows it", async () => {
		expect(
			await saying({
				p1: [{ motionId: "M-1", body: "Buy chairs" }],
				p2: [accepted("Buy ten chairs")],
				p3: [],
			}),
		).toBe("p2|Board: Motion M-1 “Buy ten chairs” was accepted.");
	});

	it("takes its title from an earlier protocol when the latest leaves it out", async () => {
		expect(
			await saying({
				p1: [{ motionId: "M-1", body: "Buy chairs" }],
				p2: [accepted("")],
			}),
		).toBe("p2|Board: Motion M-1 “Buy chairs” was accepted.");
		expect(await saying({ p2: [accepted("")] })).toBe(
			"p2|Board: Motion M-1 was accepted.",
		);
	});

	it("is not told when the public text does not say it", async () => {
		expect(await saying({ p1: [] })).toBeUndefined();
		expect(
			await saying({ p1: [{ motionId: "M-1", body: "Buy chairs" }] }),
		).toBeUndefined();
		expect(
			await decisionNews(
				{ get: async () => undefined, motionsIn: async () => [] },
				decided,
			),
		).toBeUndefined();
	});
});

it("tells an assigned todo only when its public text is there", async () => {
	const news = await assignmentNews(
		{ publicText: async () => ({ protocolId: "p", body: "Ask @anna" }) },
		"T-7",
	);
	expect(news!.say("Board", { locale: "en" })).toBe(
		"Board: Todo T-7 “Ask …” has been assigned.",
	);
	expect(
		await assignmentNews({ publicText: async () => undefined }, "T-7"),
	).toBeUndefined();
});
