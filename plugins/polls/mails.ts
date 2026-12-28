/*
 * The mails of a poll: that somebody is asked, a reminder, the date that was chosen, that a question is over, and to the
 * organiser that the deadline is over. A mail names the poll and links to it; the chosen date is in the mail and in a
 * calendar file. It holds neither the text nor any answer, because mail leaves the instance.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { answerPage, pollPage } from "./paths.ts";
import { participantsOf } from "./polling.ts";
import type { Participant, Poll } from "./schema.ts";
import { slotText } from "./slots.ts";
import { openToken } from "./tokens.ts";
import type { PollOption } from "./types.ts";

type Context = Pick<
	ServerContext,
	"config" | "db" | "plugins" | "secrets" | "users"
>;

/** The language for somebody nobody knows more about than their address, when the organiser's is unknown too. */
const FALLBACK_LOCALE = "en";

export const OCCASIONS = [
	"invited",
	"reminder",
	"chosen",
	"over",
	"deadline",
] as const;
export type Occasion = (typeof OCCASIONS)[number];

const TEXTS: Record<
	Occasion,
	{ subject: typeof m.mail_invited_subject; intro: typeof m.mail_invited }
> = {
	invited: { subject: m.mail_invited_subject, intro: m.mail_invited },
	reminder: { subject: m.mail_reminder_subject, intro: m.mail_reminder },
	chosen: { subject: m.mail_chosen_subject, intro: m.mail_chosen },
	over: { subject: m.mail_over_subject, intro: m.mail_over },
	deadline: { subject: m.mail_deadline_subject, intro: m.mail_deadline },
};

/** The date that was chosen in a poll. */
export const chosenOption = (row: Poll): PollOption =>
	row.options.find(({ id }) => id === row.chosen)!;

/** The text of a mail about a poll, in the language of its recipient. */
export function mailText(
	occasion: Occasion,
	row: Poll,
	{
		url,
		personal,
		locale,
		organiser,
	}: { url: string; personal: boolean; locale: string; organiser: string },
): { subject: string; text: string } {
	const { subject, intro } = TEXTS[occasion];
	const zone = row.timeZone;
	const isOpen = occasion === "invited" || occasion === "reminder";
	return {
		subject: subject({ title: row.title }, { locale }),
		text: [
			intro({ organiser }, { locale }),
			row.title,
			...(occasion === "chosen"
				? [
						m.mail_date(
							{ date: slotText(chosenOption(row), { locale }), zone },
							{ locale },
						),
					]
				: []),
			...(isOpen && row.deadline !== null
				? [
						m.mail_until(
							{ deadline: Temporal.PlainDateTime.from(row.deadline), zone },
							{ locale },
						),
					]
				: []),
			url,
			...(personal && isOpen ? [m.mail_personal({}, { locale })] : []),
		].join("\n\n"),
	};
}

export interface Mails {
	/** Writes to those of the poll who pass, once for each occasion. */
	send(
		occasion: Exclude<Occasion, "deadline">,
		row: Poll,
		passes?: (one: Participant) => boolean | Promise<boolean>,
	): Promise<void>;
	/** Tells the organiser that the deadline is over. */
	tellOrganiser(row: Poll): Promise<void>;
}

export function createMails(ctx: Context): Mails {
	/** Mail, while it is set up. */
	const mail = async () => {
		const found = ctx.plugins.get("builtin:mail");
		return found !== undefined && (await found.isConfigured())
			? found
			: undefined;
	};
	const absolute = (path: string) => new URL(path, ctx.config.baseUrl).href;

	/** The address and language of everybody who has one. People can switch reminders off. */
	const reachable = async (
		all: readonly Participant[],
		occasion: Occasion,
		fallback: string,
	) => {
		const people = ctx.plugins.get("builtin:people")!;
		const { recipients } = await people.recipientsOf(
			all.flatMap(({ personId }) => (personId === null ? [] : [{ personId }])),
		);
		const found: { one: Participant; to: string; locale: string }[] = [];
		for (const one of all) {
			const { personId, address } = one;
			if (address !== null) {
				found.push({ one, to: address, locale: fallback });
				continue;
			}
			const known = recipients.find((entry) => entry.personId === personId);
			if (known === undefined) continue;
			if (occasion === "reminder") {
				const person = await people.getPerson(known);
				if (!person?.reminders) continue;
			}
			found.push({ one, to: known.email, locale: known.locale });
		}
		return found;
	};

	/** The calendar file with the chosen date. */
	const fileOf = (row: Poll) => {
		const calendar = ctx.plugins.get("builtin:calendar");
		if (calendar === undefined) return {};
		const { start, end } = chosenOption(row);
		const content = calendar.buildICS([
			{
				event: {
					uid: `poll-${row.id}@${new URL(ctx.config.baseUrl).host}`,
					stamp: Temporal.Instant.from(row.endedAt!),
					title: row.title,
					start: Temporal.PlainDateTime.from(start!),
					...(end === undefined
						? {}
						: { end: Temporal.PlainDateTime.from(end) }),
					status: "CONFIRMED",
				},
				zone: row.timeZone,
			},
		]);
		return {
			attachments: [
				{
					filename: "date.ics",
					content: new TextEncoder().encode(content),
					contentType: "text/calendar; charset=utf-8",
				},
			],
		};
	};

	return {
		async send(occasion, row, passes = () => true) {
			const found = await mail();
			if (found === undefined) return;
			const owner = await ctx.users.get(row.ownerId);
			const chosen: Participant[] = [];
			for (const one of await participantsOf(ctx.db as PluginDb, row.id)) {
				if (!one.viaLink && (await passes(one))) chosen.push(one);
			}
			const file = occasion === "chosen" ? fileOf(row) : {};
			for (const { one, to, locale } of await reachable(
				chosen,
				occasion,
				owner?.locale ?? FALLBACK_LOCALE,
			)) {
				const token = openToken(ctx.secrets, one);
				await found.sendMail({
					to,
					...mailText(occasion, row, {
						url: absolute(
							token === undefined ? pollPage(row.id) : answerPage(token),
						),
						personal: token !== undefined,
						locale,
						organiser: owner?.name ?? m.person_unknown({}, { locale }),
					}),
					...file,
					locale,
					idempotencyKey: `${row.id}:${occasion}:${one.id}`,
				});
			}
		},

		async tellOrganiser(row) {
			const found = await mail();
			const owner = await ctx.users.get(row.ownerId);
			if (found === undefined || owner === undefined) return;
			const { email, locale, name } = owner;
			await found.sendMail({
				to: email,
				...mailText("deadline", row, {
					url: absolute(pollPage(row.id)),
					personal: false,
					locale,
					organiser: name,
				}),
				locale,
				idempotencyKey: `${row.id}:deadline`,
			});
		},
	};
}
