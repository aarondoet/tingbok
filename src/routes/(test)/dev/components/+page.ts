import { error } from "@sveltejs/kit";
import type { Component } from "svelte";
import type { PageLoad } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

type Module = { default: Component };
type Examples = Record<string, () => Promise<Module>>;

/** One gallery entry: the example's name (its file name) and its component. */
export type Entry = { name: string; component: Component };

async function entries(examples: Examples): Promise<Entry[]> {
	return Promise.all(
		Object.entries(examples).map(async ([path, load]) => ({
			name: path.slice(path.lastIndexOf("/") + 1, -".example.svelte".length),
			component: (await load()).default,
		})),
	);
}

/** Every `*.example.svelte` beside the SDK's core components and the host's shell components. */
async function gallery() {
	return {
		marker: MARKER,
		core: await entries(
			import.meta.glob<Module>("/packages/plugin-sdk/src/ui/*.example.svelte"),
		),
		shell: await entries(
			import.meta.glob<Module>("/src/lib/components/*.example.svelte"),
		),
	};
}

/**
 * The examples are loaded only where test routes exist (development and e2e builds). Elsewhere
 * `__TEST_ROUTES__` is the constant `false`, so the bundler drops `gallery()` and, with it, every
 * example: the production build contains none of them.
 */
export const load: PageLoad = () => (__TEST_ROUTES__ ? gallery() : error(404));
