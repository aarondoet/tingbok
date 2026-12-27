import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import manifest from "./manifest.js";

const saveInput = v.object({ note: v.pipe(v.string(), v.minLength(1)) });
const saveOutput = v.object({ note: v.string() });

export default defineServer({
	manifest,
	actions: { save: { input: saveInput, output: saveOutput } },
	setup: ({ actions, asSystem, db, hooks, protocols }) => {
		const saved = hooks.defineHook("saved", saveInput);
		hooks.before("auth.login", () => {});
		hooks.before("plugin.disable", () => {});
		hooks.collect("export.pdf.section", ({ locale }) => [
			{
				id: "example:surface/marker",
				title: m.title({}, { locale }),
				html: `<p>${m.marker({}, { locale })}</p>`,
			},
		]);
		actions.define("save", {
			input: saveInput,
			output: saveOutput,
			permission: "example:surface.use",
			handler: async ({ note }) => {
				await db.transaction((tx) => hooks.run(saved, { note }, { tx }));
				return { note };
			},
		});
		const titleOf = async (protocolId: string) =>
			(await protocols.get(protocolId))?.title;
		return {
			/** The title of a protocol, for whoever the calling code acts for. */
			titleOf,
			/** The title of any protocol: this export answers for what its callers do with it. */
			titleOfAny: (protocolId: string) => asSystem(() => titleOf(protocolId)),
		};
	},
});
