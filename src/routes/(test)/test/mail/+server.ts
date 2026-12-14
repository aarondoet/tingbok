import { error, json } from "@sveltejs/kit";
import type { PluginId } from "@tingbok/plugin-sdk";
import type { Values } from "@tingbok/plugin-sdk/runtime";
import { pluginServers } from "#lib/plugin-runtime/live.ts";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import { globalSettings } from "../../../../plugins/builtin/mail/manifest.ts";
import type { MailExports } from "../../../../plugins/builtin/mail/types.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const PLUGIN = "builtin:mail" as PluginId;

/**
 * Test-only. `?op=configure&host=…&port=…` writes the global settings with an SMTP server that needs no
 * login. `?op=send&key=…&to=…&subject=…` queues a mail through the plugin's `sendMail` export of this
 * instance, answering whether it was a duplicate of an earlier call with the same key.
 */
async function handle(url: URL) {
	switch (url.searchParams.get("op")) {
		case "configure": {
			const patch = {
				smtp: {
					host: url.searchParams.get("host") ?? "",
					port: Number(url.searchParams.get("port") ?? "25"),
					security: "none",
					user: "",
					password: "",
					from: "tingbok@example.org",
				},
				sendsPerMinute: 1000,
				deliveryLogRetentionDays: 90,
			};
			await settingsStore()
				.forPlugin(PLUGIN, { global: globalSettings })
				.global.set(patch as Values, {
					actor: { kind: "user", id: "test-admin" },
				});
			return json({ ok: true, marker: MARKER });
		}
		case "send": {
			const mail = pluginServers().access(PLUGIN).get(PLUGIN) as
				MailExports | undefined;
			if (mail === undefined) return error(500, "builtin:mail is not running");
			const result = await mail.sendMail({
				to: url.searchParams.get("to") ?? "",
				subject: url.searchParams.get("subject") ?? "",
				text: "B",
				idempotencyKey: url.searchParams.get("key") ?? "",
			});
			return json({ ...result, marker: MARKER });
		}
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
