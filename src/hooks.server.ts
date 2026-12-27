import type { Handle, ServerInit } from "@sveltejs/kit/hooks";
import { sequence } from "@sveltejs/kit/hooks";
import { registerUpgradeHandler } from "../server/upgrade.ts";
import { handleUpgrade } from "#lib/server/ws/upgrade.ts";
import { startCollab } from "#lib/server/collab/index.ts";
import { startLive } from "#lib/server/live/index.ts";
import { handleAuth } from "#lib/server/auth/handle.ts";
import { startAuth } from "#lib/server/auth/index.ts";
import { handleLocale, provideRequestContext } from "#lib/server/i18n.ts";
import { handleRequests } from "#lib/server/requests.ts";
import { handleSeo } from "#lib/server/seo/handle.ts";
import { handleSecurityHeaders } from "#lib/server/http/security-headers.ts";
import { handleConditional } from "#lib/server/seo/etag.ts";
import { originCheck } from "#lib/server/http/origin.ts";
import { takesWithoutOrigin } from "#lib/plugin-runtime/routes.ts";
import { startBus } from "#lib/server/bus/index.ts";
import { startDatabase } from "#lib/server/db/index.ts";
import { startStorage } from "#lib/server/storage/index.ts";
import { startJobs } from "#lib/server/jobs/index.ts";
import { lateBoundJobs } from "#lib/plugin-runtime/queue.ts";
import { startPermissions } from "#lib/server/permissions/index.ts";
import { permissionCheckFrom } from "#lib/server/permissions/hook.ts";
import {
	connectTimezoneHook,
	hookEngine,
	registrations,
} from "#lib/plugin-runtime/instance.ts";
import {
	handleActivation,
	startFirstBoot,
	startPluginActivation,
	startPluginServers,
} from "#lib/plugin-runtime/live.ts";
import { logger } from "#lib/server/log.ts";
import { drain } from "#lib/server/shutdown.ts";
import { startup } from "#lib/server/startup.ts";
import { registerLifecycle } from "../server/lifecycle.ts";

export const init: ServerInit = async () => {
	const config = startup();
	await startDatabase(config);
	// The bus sends through the pool and tells the permission cache about changes of other instances.
	await startBus(config);
	await startStorage(config);
	// Authentication first: the jobs of the background group refresh use it when they run.
	startAuth(config);
	// The bundled plugins' server setups define their jobs, so they run before the queue starts.
	await startPluginServers();
	await startJobs(config, {
		pluginJobs: lateBoundJobs(() => registrations.jobDefinitions()),
	});
	// The hooks engine: `permission.check` may deny after the rule, and `getTimezone()` asks `time.timezone`.
	startPermissions(config, { check: permissionCheckFrom(hookEngine.denies) });
	// The collaboration server: its bus subscriptions come after the permission cache's, so the cache is
	// already dropped when a change of the access lists reaches it.
	startCollab(config);
	startLive(config);
	// The plugins that run: the stored enablement, read now and again on every change.
	await startPluginActivation();
	// On a database that never stored the enablement, the built-in plugins are enabled now (once).
	await startFirstBoot(config);
	connectTimezoneHook();
	if (import.meta.env.DEV) {
		// Development only: a server entry change runs its setup again (server/vite-plugins.ts).
		const { installDevReload } = await import("#lib/plugin-runtime/dev.ts");
		installDevReload();
	}
	provideRequestContext();
	registerUpgradeHandler(handleUpgrade);
	registerLifecycle({
		// A jobs-only instance (WORKER_ONLY) serves no HTTP or WebSocket traffic.
		listen: config.workers.mode !== "only",
		shutdown: () => drain(),
	});
	logger.info({ workers: config.workers.mode }, "Instance started");
};

/** Posts of forms come from the app's own pages; a plugin's route without a sign-in also takes those of servers. */
const handleOrigin = originCheck({
	enabled: !import.meta.env.DEV,
	takesWithoutOrigin: ({ route, params, request }) =>
		route.id === "/api/v1/plugins/[...path]" &&
		takesWithoutOrigin(registrations, params.path!, request.method),
});

/**
 * Request handling. The request context comes first, so every line of the request names it; the
 * locale strategy runs after the session is loaded (authentication).
 */
export const handle: Handle = sequence(
	handleSecurityHeaders,
	handleConditional,
	handleRequests,
	handleSeo,
	handleActivation,
	handleOrigin,
	handleAuth,
	handleLocale,
);

/** Typed errors for invalid remote-function input; unexpected errors are logged. */
export { handleError } from "#lib/server/errors.ts";
