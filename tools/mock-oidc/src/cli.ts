/**
 * `npm run mock-oidc`: runs the mock OIDC provider standalone (Playwright, compose, a second
 * terminal). Configured with MOCK_OIDC_* variables; binds to 127.0.0.1 unless MOCK_OIDC_HOST says
 * otherwise (compose sets 0.0.0.0 inside its network).
 */
import { defaultOptions, MockOidcError, startMockOidc } from "./server.ts";

try {
	const running = await startMockOidc(defaultOptions(process.env), {
		port: Number(process.env.MOCK_OIDC_PORT ?? 4010),
		host: process.env.MOCK_OIDC_HOST ?? "127.0.0.1",
	});
	console.log(
		`Mock OIDC provider: ${running.mock.options.issuer} (listening on ${running.url})`,
	);
	const stop = () => void running.close().then(() => process.exit(0));
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
} catch (error) {
	if (!(error instanceof MockOidcError)) throw error;
	console.error(error.message);
	process.exit(1);
}
