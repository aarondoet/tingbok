import { eq } from "drizzle-orm";
import type { Auth } from "@tingbok/plugin-sdk/auth";
import type { Transaction } from "../db/client.ts";
import { db } from "../db/index.ts";
import { user } from "../db/schema/index.ts";

/** The host implementation to inject as `ctx.auth.localeOf` when building plugin contexts. */
export const localeOf: Auth["localeOf"] = async (userId) => {
	const found = await db().query.user.findFirst({
		where: { id: userId },
		columns: { locale: true },
	});
	if (!found) throw new Error("User not found");
	return found.locale;
};

/** Saves the user's language inside the caller's transaction. */
export async function setUserLocale(
	tx: Transaction,
	userId: string,
	locale: string,
): Promise<void> {
	await tx.update(user).set({ locale }).where(eq(user.id, userId));
}
