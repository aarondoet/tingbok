/*
 * The mail to the administrators when a target takes no files any more: one for each target, until it works again. It
 * names the target and links to the administration, and says nothing about the protocols.
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/mail";
import { m } from "./i18n.gen.js";
import type { Target } from "./schema.ts";

export const PERMISSION = "tingbok:archive.manage";
const PAGE = 100;

export function createWarning(ctx: ServerContext) {
	/** Everybody with an account who manages the archive. */
	const administrators = async () => {
		const found: Awaited<ReturnType<typeof ctx.users.list>> = [];
		let after: string | undefined;
		for (;;) {
			const users = await ctx.users.list({
				limit: PAGE,
				...(after === undefined ? {} : { after }),
			});
			for (const user of users) {
				const manages = await ctx.asUser(user.id, () =>
					ctx.permissions.allows({ permission: PERMISSION }),
				);
				if (manages) found.push(user);
			}
			if (users.length < PAGE) return found;
			after = users.at(-1)!.id;
		}
	};

	return async ({
		id,
		name,
		recoveries,
	}: Pick<Target, "id" | "name" | "recoveries">): Promise<void> => {
		const mail = ctx.plugins.get("builtin:mail");
		if (mail === undefined || !(await mail.isConfigured())) return;
		for (const user of await administrators()) {
			const { locale } = user;
			await mail.sendMail({
				to: user.email,
				subject: m.mail_subject({ name }, { locale }),
				text: [
					m.mail_intro({ name }, { locale }),
					m.mail_next({}, { locale }),
					new URL("/admin/plugins", ctx.config.baseUrl).href,
				].join("\n\n"),
				locale,
				idempotencyKey: `${id}:${recoveries}:${user.id}`,
			});
		}
	};
}
