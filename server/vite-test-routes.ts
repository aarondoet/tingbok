import type { Plugin } from "vite";

/**
 * Defines `__TEST_ROUTES__`: true in development (and Vitest) and in builds made with
 * `TINGBOK_TEST_ROUTES=1` (the build the e2e tests run against), false in every other build,
 * including the Docker image. Test-only routes under `src/routes/(test)/` answer 404 when it is
 * false, and their code is folded away.
 */
export function testRoutes(
	env: Record<string, string | undefined> = process.env,
): Plugin {
	return {
		name: "tingbok:test-routes",
		config: (_, { command }) => ({
			define: {
				__TEST_ROUTES__: JSON.stringify(
					command === "serve" || env.TINGBOK_TEST_ROUTES === "1",
				),
			},
		}),
	};
}
