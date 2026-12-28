/*
 * What is announced, and where: from an event to the messages of the channels that a meeting type chose for it. The
 * code runs at system level, so it takes texts only from the public version, and a motion or a todo whose latest
 * state is internal is not announced at all.
 */
import type { PluginExports, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { NewMessage } from "./queue.ts";
import type { Channel } from "./schema.ts";
import {
	type Meeting,
	messageText,
	sayAssigned,
	sayDecided,
	type Say,
} from "./text.ts";
import type { ChatEvent, Occasion, Subscription } from "./types.ts";

/** Nothing is announced about a meeting that was longer ago, so that importing old minutes stays quiet. */
export const OLDEST_DAYS = 30;

export type AnnounceDeps = {
	protocols: Pick<ServerContext["protocols"], "get" | "getType">;
	timeZone: ServerContext["time"]["getTimezone"];
	now: () => Temporal.Instant;
	baseUrl: string;
	subscriptions: (typeId: string) => Promise<Subscription[]>;
	channels: (ids: readonly string[]) => Promise<Channel[]>;
	queue: (occasionKey: string, messages: NewMessage[]) => Promise<void>;
};

/** A protocol with what a message says about it; `undefined` once it is gone. */
export async function meetingOf(
	{ protocols, baseUrl }: Pick<AnnounceDeps, "protocols" | "baseUrl">,
	protocolId: string,
): Promise<{ typeId: string; meeting: Meeting } | undefined> {
	const protocol = await protocols.get(protocolId);
	const type = protocol && (await protocols.getType(protocol.typeId));
	if (protocol === undefined || type === undefined) return undefined;
	return {
		typeId: protocol.typeId,
		meeting: {
			type: type.name,
			date: protocol.date,
			url: `${baseUrl}/protocols/${protocol.slug}`,
		},
	};
}

async function isLongAgo(
	deps: AnnounceDeps,
	date: Meeting["date"],
	of: { protocolId: string; typeId: string },
): Promise<boolean> {
	const today = deps
		.now()
		.toZonedDateTimeISO(await deps.timeZone(of))
		.toPlainDate();
	const day = Temporal.PlainDate.from(date.toString().slice(0, 10));
	return (
		Temporal.PlainDate.compare(day, today.subtract({ days: OLDEST_DAYS })) < 0
	);
}

const toChannels = (
	channels: readonly Channel[],
	{ typeId, meeting }: { typeId: string; meeting: Meeting },
	about: { protocolId: string; occasion: Occasion; say: Say },
): NewMessage[] =>
	channels.map(({ id, locale }) => ({
		channelId: id,
		occasion: about.occasion,
		locale,
		text: messageText(meeting, locale, about.say),
		protocolId: about.protocolId,
		typeId,
	}));

/** Announces something about a protocol in the channels its meeting type chose for the event. */
export async function announce(
	deps: AnnounceDeps,
	about: {
		event: ChatEvent;
		occasionKey: string;
		protocolId: string;
		say: Say;
	},
): Promise<void> {
	const { event, occasionKey, protocolId, say } = about;
	const found = await meetingOf(deps, protocolId);
	if (found === undefined) return;
	const { typeId, meeting } = found;
	const wanted = (await deps.subscriptions(typeId))
		.filter(({ events }) => events.includes(event))
		.map(({ channel }) => channel);
	if (wanted.length === 0) return;
	if (await isLongAgo(deps, meeting.date, { protocolId, typeId })) return;
	await deps.queue(
		occasionKey,
		toChannels(await deps.channels(wanted), found, {
			protocolId,
			occasion: event,
			say,
		}),
	);
}

/** Posts what a rule says. A rule is set up on purpose, so the age of the meeting does not matter. */
export async function announceRule(
	deps: AnnounceDeps,
	run: { ruleRunId: string; protocolId: string; channel: string; say: Say },
): Promise<void> {
	const found = await meetingOf(deps, run.protocolId);
	if (found === undefined) return;
	await deps.queue(
		`rule:${run.ruleRunId}`,
		toChannels(await deps.channels([run.channel]), found, {
			protocolId: run.protocolId,
			occasion: "rule",
			say: run.say,
		}),
	);
}

/** Something to announce: the protocol it stands in and what to say. */
type News = { protocolId: string; say: Say };

/** A decision as the public text has it; `undefined` when it does not say it, or no longer. */
export async function decisionNews(
	motions: Pick<
		NonNullable<PluginExports["builtin:motions"]>,
		"get" | "motionsIn"
	>,
	{ motionId, status }: { motionId: string; status: "accepted" | "declined" },
): Promise<News | undefined> {
	const motion = await motions.get(motionId);
	let place: string | undefined;
	// The latest protocol first. One that only takes the motion up again may leave its text out.
	for (const protocolId of [...(motion?.protocolIds ?? [])].reverse()) {
		const shown = (await motions.motionsIn(protocolId)).find(
			(entry) => entry.motionId === motionId,
		);
		if (shown === undefined) continue;
		if (place === undefined) {
			if (shown.status !== status) return undefined;
			place = protocolId;
		}
		if (shown.body !== "") {
			return {
				protocolId: place,
				say: sayDecided({ id: motionId, text: shown.body, status }),
			};
		}
	}
	return place === undefined
		? undefined
		: {
				protocolId: place,
				say: sayDecided({ id: motionId, text: "", status }),
			};
}

/** An assignment of a todo that the public text shows. */
export async function assignmentNews(
	todos: Pick<NonNullable<PluginExports["builtin:todos"]>, "publicText">,
	todoId: string,
): Promise<News | undefined> {
	const shown = await todos.publicText(todoId);
	return (
		shown && {
			protocolId: shown.protocolId,
			say: sayAssigned({ id: todoId, text: shown.body }),
		}
	);
}
