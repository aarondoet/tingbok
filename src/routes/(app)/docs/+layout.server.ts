import { m } from "#lib/i18n/generated/messages.js";
import { docsLibrary } from "#lib/server/docs/index.ts";
import type { LayoutServerLoad } from "./$types";

/**
 * The pages of the documentation, for the sidebar and the overview. They are public: the texts describe the
 * software, and no page holds data of the instance beyond the plugins that run.
 */
export const load: LayoutServerLoad = ({ locals }) => ({
	docs: docsLibrary()
		.groups(locals.i18n.locale)
		.map((group) =>
			group.id === "developer"
				? {
						...group,
						pages: [
							...group.pages,
							// The list of operations is a page of its own, built from the OpenAPI document.
							{
								href: "/docs/api",
								title: m.docs_api_operations(),
								audience: "developer" as const,
							},
						],
					}
				: group,
		),
});
