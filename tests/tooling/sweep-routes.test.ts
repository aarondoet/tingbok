import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLUGIN_PAGES, ROUTE_PAGES } from "../e2e/sweep-routes.ts";

/*
 * The accessibility sweep (tests/e2e/sweep.test.ts) covers every page: a new route or plugin page must be
 * added to tests/e2e/sweep-routes.ts, and an entry must name one that exists.
 */

// The test-only pages are no part of the app, apart from the gallery of its components.
const GALLERY = "src/routes/(test)/dev/components/+page.svelte";

const routes = globSync("src/routes/**/+{page,error}.svelte").filter(
	(file) => !file.startsWith("src/routes/(test)/") || file === GALLERY,
);

const pluginPages = globSync("src/plugins/builtin/*/client.ts").flatMap(
	(file) =>
		[...readFileSync(file, "utf8").matchAll(/ui\.route\(\s*"([^"]+)"/g)].map(
			(match) => `${file.split("/").at(-2)} ${match[1]}`,
		),
);

describe("the accessibility sweep", () => {
	it("covers every page of the app, and names only pages that exist", () => {
		expect(routes.length).toBeGreaterThan(20);
		expect(Object.keys(ROUTE_PAGES).toSorted()).toEqual(routes.toSorted());
	});

	it("covers every page of the built-in plugins, and names only pages that exist", () => {
		expect(pluginPages.length).toBeGreaterThan(5);
		expect(Object.keys(PLUGIN_PAGES).toSorted()).toEqual(
			pluginPages.toSorted(),
		);
	});
});
