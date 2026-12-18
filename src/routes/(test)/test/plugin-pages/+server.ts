import { error, json } from "@sveltejs/kit";
import { m } from "#lib/i18n/generated/messages.js";
import { disablePlugin, enablePlugin } from "#lib/plugin-runtime/admin.ts";
import { activePluginIds } from "#lib/plugin-runtime/instance.ts";
import { messages as pluginMessageModules } from "virtual:plugins/messages";
import { commandDeps } from "#lib/plugin-runtime/live.ts";
import { availableLocales } from "#lib/server/i18n.ts";
import { config } from "#lib/server/startup.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Applies `change` to each id until every one has succeeded. The admin refuses to disable a plugin that
 * another enabled plugin depends on, and to enable one whose required plugins are not enabled yet, so a
 * failed id waits for the next round, when the others are done. A round without progress throws its error.
 */
async function settle(
	ids: readonly string[],
	change: (id: string) => Promise<unknown>,
): Promise<void> {
	let pending = ids;
	while (pending.length > 0) {
		const failed: string[] = [];
		let lastError: unknown;
		for (const id of pending) {
			try {
				await change(id);
			} catch (reason) {
				failed.push(id);
				lastError = reason;
			}
		}
		if (failed.length === pending.length) throw lastError;
		pending = failed;
	}
}

/**
 * Test-only. `?active=a,b` enables these plugins and disables the others through the admin's own
 * commands, so the change is stored and published like any other and every instance follows it. Their
 * client entries and pages are then served. Without the parameter it answers the active ids. `?active=`
 * (empty) disables every plugin. The order of the list does not matter: dependants are disabled first and
 * dependencies enabled first.
 */
async function handle(url: URL) {
	const requested = url.searchParams.get("active");
	if (requested !== null) {
		const wanted = new Set(requested.split(",").filter(Boolean));
		const deps = commandDeps(config());
		const enabled = new Set<string>(
			(await deps.rows())
				.filter((row) => row.enabled)
				.map((row) => row.pluginId),
		);
		const actor = { kind: "system" as const };
		await settle(
			[...enabled].filter((id) => !wanted.has(id)),
			(id) => disablePlugin(deps, { id, actor }),
		);
		await settle(
			[...wanted].filter((id) => !enabled.has(id)),
			(id) => enablePlugin(deps, { id, actor }),
		);
	}
	const text = url.searchParams.get("text");
	if (text !== null) {
		return json({ text: messageText(text, url.searchParams.get("locale")) });
	}
	return json({
		active: activePluginIds(),
		marker: MARKER,
		locales: availableLocales().map(({ locale, coverage }) => ({
			locale,
			coverage,
		})),
	});
}

/**
 * The text of a message key in a locale, from core or from a bundled plugin, as the request would
 * resolve it (the locale's chain, then the active sources). Test-only.
 */
function messageText(key: string, locale: string | null): string {
	const options = { locale: locale ?? "en" };
	const core = (m as unknown as Record<string, unknown>)[key];
	if (typeof core === "function")
		return (core as (i: unknown, o: unknown) => string)({}, options);
	for (const owned of Object.values(pluginMessageModules)) {
		if (!key.startsWith(owned.prefix)) continue;
		const message = owned.messages[key.slice(owned.prefix.length)];
		if (message) return message({}, options) as unknown as string;
	}
	return key;
}

export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
