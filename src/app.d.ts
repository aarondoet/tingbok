// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	/** The package.json version, inlined at build time. */
	const __APP_VERSION__: string;
	/** True in development and in builds for the e2e tests (`TINGBOK_TEST_ROUTES=1`). */
	const __TEST_ROUTES__: boolean;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
