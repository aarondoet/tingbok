import { redirect } from "@sveltejs/kit";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import {
	instanceNoindex,
	robotsText,
	robotsWithHooks,
	seoSettings,
} from "#lib/server/seo/index.ts";
import { config } from "#lib/server/startup.ts";
import type { PageServerLoad } from "./$types";

const REFUSALS = [
	"too-large",
	"not-an-image",
	"wrong-type",
	"too-small",
	"not-square",
	"svg-rejected",
	"changed",
] as const;

/** The search-engine and sharing settings (`core:seo.manage`, admins only). */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:seo.manage", undefined, locals);
	const { value } = await seoSettings();
	const error = url.searchParams.get("error");
	return {
		siteName: value.siteName,
		descriptionEn: value.description?.en ?? "",
		descriptionDe: value.description?.de ?? "",
		imageAltEn: value.imageAlt?.en ?? "",
		imageAltDe: value.imageAlt?.de ?? "",
		image: value.image
			? {
					width: value.image.width,
					height: value.image.height,
					url: `/og-image/${value.image.hash}.${value.image.ext}`,
				}
			: null,
		favicon: value.favicon
			? { url: `/icons/${value.favicon.hash}-32.png` }
			: null,
		instanceNoindex: instanceNoindex(),
		robots: robotsText(
			await robotsWithHooks(hookEngine.core, config().publicUrl),
		),
		saved: url.searchParams.get("saved") === "1",
		refusal: REFUSALS.find((reason) => reason === error) ?? null,
	};
};
