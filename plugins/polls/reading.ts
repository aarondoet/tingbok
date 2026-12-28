/*
 * What each reader sees of a poll. It exists for whoever started it, for those who are asked, and for those who have one
 * of its links. The organiser sees every answer; the others see those of a poll that is open to them, in a question only
 * once it is over. Nobody sees who chose what in an anonymous poll, because nobody knows. Mail addresses are for the
 * organiser alone.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, desc, eq, exists, isNull, or } from "drizzle-orm";
import type { PollView } from "./actions.ts";
import { m } from "./i18n.gen.js";
import { answerPage } from "./paths.ts";
import { isOver, participantsOf, stateOf } from "./polling.ts";
import { tally } from "./rules.ts";
import { participant, type Participant, poll, type Poll } from "./schema.ts";
import { openToken } from "./tokens.ts";

/** The longest list of polls on the page. */
export const LIST_MAX = 200;

/** How somebody came to a poll. */
export interface Reader {
	/** They started it. */
	mine: boolean;
	/** How they take part; without it they came through the shared link, or only run the poll. */
	own?: Participant | undefined;
	/** They came through the shared link and are nobody yet. */
	joining?: boolean;
}

export function createReading(ctx: ServerContext, now: () => Temporal.Instant) {
	const people = () => ctx.plugins.get("builtin:people")!;
	const engine = () => ctx.plugins.get("tingbok:ballots")!;

	/** The person of whoever is signed in. */
	const ownPerson = async (): Promise<string | undefined> => {
		const { kind, id } = ctx.actor();
		if (kind !== "user") return undefined;
		return (await ctx.asSystem(() => people().personOfUser(id!)))?.personId;
	};

	const takesPart = async (
		db: PluginDb,
		pollId: string,
	): Promise<Participant | undefined> => {
		const personId = await ownPerson();
		if (personId === undefined) return undefined;
		const [row] = await db
			.select()
			.from(participant)
			.where(
				and(eq(participant.pollId, pollId), eq(participant.personId, personId)),
			);
		return row;
	};

	const isMine = ({ ownerId }: Poll) => {
		const { kind, id } = ctx.actor();
		return kind === "user" && id === ownerId;
	};

	/** How whoever is signed in relates to a poll; undefined when it does not exist for them. */
	const readerOf = async (
		db: PluginDb,
		row: Poll,
	): Promise<Reader | undefined> => {
		const own = await takesPart(db, row.id);
		const mine = isMine(row);
		return mine || own !== undefined ? { mine, own } : undefined;
	};

	const nameOf = async (
		{ personId, address, name }: Participant,
		mine: boolean,
	): Promise<string> => {
		if (personId !== null) {
			const found = await ctx.asSystem(() => people().getPerson({ personId }));
			return found?.displayName ?? m.person_unknown();
		}
		if (address !== null && mine) {
			return name === null ? address : `${name} <${address}>`;
		}
		return name ?? m.guest();
	};

	/** Of these people, those who can neither sign in nor get a mail. */
	const unreachable = async (
		all: readonly Participant[],
	): Promise<Set<string>> => {
		const ids = all.flatMap(({ personId, token }) =>
			// Only somebody without an account has a personal link.
			personId === null || token === null ? [] : [{ personId }],
		);
		const { omitted } = await ctx.asSystem(() => people().recipientsOf(ids));
		return new Set(omitted.map(({ personId }) => personId));
	};

	/** Whether somebody is asked in an open poll and has not answered. */
	const isWaiting = async (row: Poll, own: Participant): Promise<boolean> => {
		if (isOver(row, now())) return false;
		if (!row.anonymous) return own.answers === null;
		if (row.ballotId === null) return false;
		const ballot = await ctx.asSystem(() =>
			engine().forVoter({ ballotId: row.ballotId!, personId: own.id }),
		);
		return ballot?.status === "open";
	};

	const viewOf = async (
		db: PluginDb,
		row: Poll,
		{ mine, own, joining = false }: Reader,
	): Promise<PollView> => {
		const over = isOver(row, now());
		const mayAnswer = !over && (own !== undefined || joining);
		const everybody = await participantsOf(db, row.id);
		const answered = everybody.filter(({ answers }) => answers !== null);
		// The numbers of a question wait for its end, so that earlier answers influence nobody.
		const seesNumbers =
			!row.anonymous && (mine || (row.kind === "dates" ? row.open : over));
		const seesPeople =
			!row.anonymous && (mine || (row.open && (row.kind === "dates" || over)));
		const lost = mine ? await unreachable(everybody) : new Set<string>();
		const listed: NonNullable<PollView["people"]> = [];
		if (mine || seesPeople) {
			for (const one of mine ? everybody : answered) {
				listed.push({
					id: one.id,
					name: await nameOf(one, mine),
					viaLink: one.viaLink,
					unreachable: one.personId !== null && lost.has(one.personId),
					...(one.answers === null ? {} : { answers: one.answers }),
				});
			}
			listed.sort((a, b) => a.name.localeCompare(b.name));
		}
		const { ballotId } = row;
		const inEngine = async () => {
			if (ballotId === null || over) return {};
			const running = await ctx.asSystem(() => engine().get(ballotId));
			const ballot =
				own &&
				(await ctx.asSystem(() =>
					engine().forVoter({ ballotId, personId: own.id }),
				));
			return {
				...(ballot === undefined ? {} : { ballot }),
				...(mine
					? {
							turnout: { answered: running!.voted, asked: running!.heads },
						}
					: {}),
			};
		};
		const counts = seesNumbers
			? tally(
					row.options,
					answered.map(({ answers }) => answers!),
				)
			: row.counts === null
				? undefined
				: Object.fromEntries(
						Object.entries(row.counts).map(([id, yes]) => [
							id,
							{ yes, maybe: 0 },
						]),
					);
		const link = mine ? openToken(ctx.secrets, row) : undefined;
		const planned = row.outcome?.protocolId;
		const protocol =
			planned === undefined ? undefined : await ctx.protocols.get(planned);
		const organiser = await ctx.users.get(row.ownerId);
		return {
			id: row.id,
			kind: row.kind,
			title: row.title,
			body: row.body,
			state: stateOf(row),
			organiser: organiser?.name ?? m.person_unknown(),
			timeZone: row.timeZone,
			...(row.deadline === null ? {} : { deadline: row.deadline }),
			options: row.options,
			multiple: row.multiple,
			anonymous: row.anonymous,
			open: row.open,
			mine,
			joining,
			mayAnswer,
			...(own === undefined || own.answers === null
				? {}
				: { own: own.answers }),
			...(await inEngine()),
			...(mine || seesPeople ? { people: listed } : {}),
			...(counts === undefined ? {} : { counts }),
			...(link === undefined
				? {}
				: { link: new URL(answerPage(link), ctx.config.baseUrl).href }),
			...(row.chosen === null
				? {}
				: { chosen: row.chosen, outcome: row.outcome!.as }),
			...(protocol === undefined ? {} : { protocol: protocol.slug }),
		};
	};

	/** The polls of whoever is signed in: those still open first, then the newest. */
	const listed = async (db: PluginDb) => {
		const personId = await ownPerson();
		const isAsked =
			personId === undefined
				? undefined
				: exists(
						db
							.select({ id: participant.id })
							.from(participant)
							.where(
								and(
									eq(participant.pollId, poll.id),
									eq(participant.personId, personId),
								),
							),
					);
		const rows = await db
			.select()
			.from(poll)
			.where(or(eq(poll.ownerId, ctx.actor().id!), isAsked))
			.orderBy(desc(isNull(poll.endedAt)), desc(poll.createdAt), asc(poll.id))
			.limit(LIST_MAX + 1);
		const polls = [];
		for (const row of rows.slice(0, LIST_MAX)) {
			const own = await takesPart(db, row.id);
			polls.push({
				id: row.id,
				title: row.title,
				kind: row.kind,
				state:
					isOver(row, now()) && row.endedAt === null ? "ended" : stateOf(row),
				...(row.deadline === null ? {} : { deadline: row.deadline }),
				mine: isMine(row),
				waiting: own !== undefined && (await isWaiting(row, own)),
			} as const);
		}
		return { polls, more: rows.length > LIST_MAX };
	};

	return { readerOf, viewOf, listed, isWaiting, ownPerson, takesPart, isMine };
}
