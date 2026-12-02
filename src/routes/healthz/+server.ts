import { appVersion } from "#lib/server/version.ts";
import type { RequestHandler } from "./$types";

/** Liveness: the process serves requests. Reports the app version. */
export const GET: RequestHandler = () =>
	Response.json({ status: "ok", version: appVersion });
