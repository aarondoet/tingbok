import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { collabDevServer } from "./server/vite-collab-dev.ts";
import { i18n } from "./server/vite-i18n.ts";
import { plugins as tingbokPlugins } from "./server/vite-plugins.ts";
import { testRoutes } from "./server/vite-test-routes.ts";
import { mockOidcDev } from "./tools/mock-oidc/src/vite.ts";

const { version } = JSON.parse(
	readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as {
	version: string;
};

/** The attribute value Svelte writes for the replayed `load` and `error` events of images. */
const SVELTE_REPLAY_HANDLER = "this.__e=event";
const SVELTE_REPLAY_HANDLER_HASH =
	`sha256-${createHash("sha256").update(SVELTE_REPLAY_HANDLER).digest("base64")}` as const;

export default defineConfig({
	define: { __APP_VERSION__: JSON.stringify(version) },
	plugins: [
		testRoutes(),
		i18n(),
		tingbokPlugins(),
		tailwindcss(),
		collabDevServer(),
		mockOidcDev(),
		sveltekit({
			adapter: adapter(),
			compilerOptions: { runes: true, experimental: { async: true } },
			experimental: { remoteFunctions: true },
			// The app checks the origin of form posts itself, with one exception for the routes of plugins
			// (src/lib/server/http/origin.ts). This switches off SvelteKit's own check, not the one of remote functions.
			csrf: { trustedOrigins: ["*"] },
			// Scripts run only with a per-response nonce (SvelteKit adds it to its own scripts and to
			// `%sveltekit.nonce%` in app.html). `form-action` is left out on purpose: the sign-in form
			// answers with a redirect to the identity provider, and browsers apply `form-action` to that
			// redirect too, so naming 'self' would block sign-in. See docs/security.md.
			csp: {
				mode: "nonce",
				directives: {
					"default-src": ["self"],
					"script-src": ["self"],
					"style-src": ["self"],
					// Svelte renders some `style` attributes (inline sizes of the bars and editors). Those
					// attributes run no script; scripts keep their nonce.
					// Svelte's server output gives an `img` that may load before hydration these two
					// attributes, which replay the event. They are the only inline handlers: allowed by hash.
					"script-src-attr": ["unsafe-hashes", SVELTE_REPLAY_HANDLER_HASH],
					"style-src-attr": ["unsafe-inline"],
					"img-src": ["self", "data:"],
					"font-src": ["self", "data:"],
					"connect-src": ["self"],
					"manifest-src": ["self"],
					"object-src": ["none"],
					"base-uri": ["none"],
					"frame-ancestors": ["none"],
				},
			},
		}),
	],
});
