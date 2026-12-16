import { error, json } from "@sveltejs/kit";
import * as v from "valibot";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import type { Values } from "@tingbok/plugin-sdk/runtime";
import { db } from "#lib/server/db/index.ts";
import { meetingType } from "#lib/server/db/schema/meeting-types.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const PLUGIN = "fixture:settings" as const;

/** The `settings.changed` payloads this process observed. */
const observedChanges: unknown[] = [];
let observing = false;

/** The fixture plugin's settings: one secret per scope. */
const schemas = {
	global: v.object({
		label: v.optional(v.string(), "none"),
		token: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	user: v.object({
		token: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	meetingType: v.object({
		label: v.optional(v.string(), "none"),
		token: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
};

/**
 * Test-only. `?op=type` creates a meeting type and returns its id. `?op=view|get&scope=…&id=…` reads
 * one scope (`get` returns the decrypted values, `view` what a browser may see). `?op=set&scope=…&id=…&patch=<JSON>`
 * writes a patch.
 */
async function handle(url: URL) {
	if (url.searchParams.get("op") === "observe") {
		if (!observing) {
			observing = true;
			hookEngine.core.after("settings.changed", (payload) => {
				observedChanges.push(payload);
			});
		}
		return json({ observing, marker: MARKER });
	}
	if (url.searchParams.get("op") === "observed") {
		return json({ changes: observedChanges, marker: MARKER });
	}
	if (url.searchParams.get("op") === "type") {
		const suffix = crypto.randomUUID().slice(0, 8);
		const [row] = await db()
			.insert(meetingType)
			.values({ name: `Type ${suffix}`, shortName: `t${suffix}` })
			.returning({ id: meetingType.id });
		return json({ id: row!.id, marker: MARKER });
	}
	const settings = settingsStore().forPlugin(PLUGIN, schemas);
	const scope = url.searchParams.get("scope") ?? "global";
	const id = url.searchParams.get("id") ?? "";
	const handleFor =
		scope === "user"
			? settings.user(id)
			: scope === "type"
				? settings.type(id)
				: settings.global;
	switch (url.searchParams.get("op")) {
		case "view":
			return json({ ...(await handleFor.view()), marker: MARKER });
		case "get":
			return json({ values: await handleFor.get(), marker: MARKER });
		case "set": {
			const patch = JSON.parse(url.searchParams.get("patch") ?? "{}") as Values;
			await handleFor.set(patch, { actor: { kind: "user", id: "test-admin" } });
			return json({ ok: true, marker: MARKER });
		}
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
