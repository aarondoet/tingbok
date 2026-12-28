/*
 * The mails to the people who may sign: that a protocol can be signed, and one reminder. A mail names the meeting type
 * and the date and links to the protocol. It holds nothing of the text, because mail leaves the instance.
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { protocolPage } from "./paths.ts";
import type { Requests } from "./requests.ts";
import type { Request } from "./schema.ts";
import type { Signing } from "./signing.ts";

export type Occasion = "requested" | "reminder";

const TEXTS: Record<
	Occasion,
	{ subject: typeof m.mail_subject; intro: typeof m.mail_intro }
> = {
	requested: { subject: m.mail_subject, intro: m.mail_intro },
	reminder: { subject: m.mail_reminder_subject, intro: m.mail_reminder_intro },
};

export function createMails(
	ctx: ServerContext,
	{ requests, signing }: { requests: Requests; signing: Signing },
) {
	const people = () => ctx.plugins.get("builtin:people")!;

	/** Who can sign for an open role now, by person, with their open roles. */
	const signersOf = async (row: Request): Promise<Map<string, string[]>> => {
		const signed = await requests.signaturesOf(ctx.db, row.id);
		const found = new Map<string, string[]>();
		for (const { name, groupId } of signing.openRoles(row, signed)) {
			for (const { personId } of await people().membersOf(groupId)) {
				if (signed.some(({ currentId }) => currentId === personId)) continue;
				found.set(personId, [...(found.get(personId) ?? []), name]);
			}
		}
		// Signing needs an account that may read everything that is signed.
		for (const personId of [...found.keys()]) {
			const userId = await people().userIdOf(personId);
			const canSign =
				userId !== undefined &&
				(await ctx.asUser(userId, () => signing.mayReadAll(row.protocolId)));
			if (!canSign) found.delete(personId);
		}
		return found;
	};

	/** Writes to everybody who can sign a protocol, once for each occasion. */
	const send = async (occasion: Occasion, row: Request, slug: string) => {
		const mail = ctx.plugins.get("builtin:mail");
		if (mail === undefined || !(await mail.isConfigured())) return;
		const signers = await signersOf(row);
		const { recipients } = await people().recipientsOf(
			[...signers.keys()].map((personId) => ({ personId })),
		);
		const { subject, intro } = TEXTS[occasion];
		for (const { personId, email, locale } of recipients) {
			if (occasion === "reminder") {
				const person = await people().getPerson({ personId });
				if (person?.reminders !== true) continue;
			}
			const protocol = m.protocol_name(
				{ type: row.typeName, date: Temporal.PlainDate.from(row.date) },
				{ locale },
			);
			await mail.sendMail({
				to: email,
				subject: subject({ protocol }, { locale }),
				text: [
					intro({ protocol }, { locale }),
					m.mail_roles({ roles: signers.get(personId)! }, { locale }),
					new URL(protocolPage(slug), ctx.config.baseUrl).href,
				].join("\n\n"),
				locale,
				idempotencyKey: `${row.id}:${occasion}:${personId}`,
			});
		}
	};

	return { send };
}
