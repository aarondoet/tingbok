/*
 * The mails to the voters: that a vote began, a reminder, and that it is over. A mail names the resolution and links to
 * it. It holds neither the text nor the result, because mail leaves the instance.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { resolutionPage, votePage } from "./paths.ts";
import type { Participant } from "./schema.ts";
import { openToken } from "./tokens.ts";
import { numberOf } from "./types.ts";
import { participantsOf, type Started } from "./voting.ts";

type Context = Pick<ServerContext, "config" | "db" | "plugins" | "secrets">;

export const OCCASIONS = ["invited", "reminder", "over", "withdrawn"] as const;
export type Occasion = (typeof OCCASIONS)[number];

const TEXTS: Record<
	Occasion,
	{ subject: typeof m.mail_invited_subject; intro: typeof m.mail_invited }
> = {
	invited: { subject: m.mail_invited_subject, intro: m.mail_invited },
	reminder: { subject: m.mail_reminder_subject, intro: m.mail_reminder },
	over: { subject: m.mail_over_subject, intro: m.mail_over },
	withdrawn: { subject: m.mail_withdrawn_subject, intro: m.mail_withdrawn },
};

/** The text of a mail about a resolution, in the language of its recipient. */
export function mailText(
	occasion: Occasion,
	row: Started,
	{ url, personal, locale }: { url: string; personal: boolean; locale: string },
): { subject: string; text: string } {
	const { subject, intro } = TEXTS[occasion];
	const name = { number: numberOf(row.number), title: row.title };
	const isOpen = occasion === "invited" || occasion === "reminder";
	return {
		subject: subject(name, { locale }),
		text: [
			intro({ kind: row.terms.name }, { locale }),
			`${name.number} ${name.title}`,
			...(isOpen
				? [
						m.mail_deadline(
							{
								deadline: Temporal.PlainDateTime.from(row.deadline),
								zone: row.timeZone,
							},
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
	/** Writes to everybody who takes part, once for each occasion. */
	send(occasion: Occasion, row: Started): Promise<void>;
}

export function createMails(ctx: Context): Mails {
	const urlFor = ({ id, token }: Participant, number: number) =>
		new URL(
			token === null
				? resolutionPage(numberOf(number))
				: votePage(openToken(ctx.secrets, { id, token })),
			ctx.config.baseUrl,
		).href;

	/** Whom to remind: who has not voted yet and takes reminders. */
	const toRemind = async (db: PluginDb, row: Started) => {
		const engine = ctx.plugins.get("tingbok:ballots")!;
		const people = ctx.plugins.get("builtin:people")!;
		const missing: Participant[] = [];
		for (const voter of await participantsOf(db, row.id)) {
			const own = await engine.forVoter({
				ballotId: row.ballotId!,
				personId: voter.personId,
			});
			if (own?.status !== "open") continue;
			const person = await people.getPerson({ personId: voter.currentId });
			if (person?.reminders) missing.push(voter);
		}
		return missing;
	};

	return {
		async send(occasion, row) {
			const mail = ctx.plugins.get("builtin:mail");
			if (mail === undefined || !(await mail.isConfigured())) return;
			const voters =
				occasion === "reminder"
					? await toRemind(ctx.db, row)
					: await participantsOf(ctx.db, row.id);
			const { recipients } = await ctx.plugins
				.get("builtin:people")!
				.recipientsOf(voters.map(({ currentId }) => ({ personId: currentId })));
			for (const { personId, email, locale } of recipients) {
				const voter = voters.find(({ currentId }) => currentId === personId)!;
				await mail.sendMail({
					to: email,
					...mailText(occasion, row, {
						url: urlFor(voter, row.number),
						personal: voter.token !== null,
						locale,
					}),
					locale,
					idempotencyKey: `${row.id}:${occasion}:${voter.id}`,
				});
			}
		},
	};
}
