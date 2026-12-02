/**
 * Dev-only Vite plugin: `npm run dev` starts the mock OIDC provider in the same process on
 * MOCK_OIDC_PORT (default 4010). A healthy mock already listening there is reused, and the mock
 * stops with the dev server. MOCK_OIDC=0 turns it off (for a real provider).
 */
import type { Plugin } from "vite";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "./server.ts";

export async function isMockRunning(port: number): Promise<boolean> {
	try {
		const response = await fetch(`http://127.0.0.1:${port}/__mock/health`);
		return response.ok;
	} catch {
		return false;
	}
}

export function mockOidcDev(
	env: Record<string, string | undefined> = process.env,
): Plugin {
	return {
		name: "tingbok:mock-oidc",
		apply: "serve",
		async configureServer(server) {
			if (env.MOCK_OIDC === "0" || env.VITEST) return;
			const port = Number(env.MOCK_OIDC_PORT ?? 4010);
			if (await isMockRunning(port)) {
				server.config.logger.info(
					`Mock OIDC provider: reusing the one on port ${port}`,
				);
				return;
			}
			const running: RunningMockOidc = await startMockOidc(
				defaultOptions(env),
				{
					port,
					host: "127.0.0.1",
				},
			);
			server.config.logger.info(
				`Mock OIDC provider: ${running.mock.options.issuer}`,
			);
			server.httpServer?.once("close", () => void running.close());
		},
	};
}
