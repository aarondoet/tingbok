import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { robotsText, robotsWithHooks } from "#lib/server/seo/index.ts";
import { config } from "#lib/server/startup.ts";
import type { RequestHandler } from "./$types";

/** The generated `robots.txt`: public pages and their files allowed, everything else disallowed. */
export const GET: RequestHandler = async () =>
	new Response(
		robotsText(await robotsWithHooks(hookEngine.core, config().publicUrl)),
		{
			headers: {
				"content-type": "text/plain; charset=utf-8",
				"cache-control": "public, max-age=300",
			},
		},
	);
