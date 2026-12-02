/**
 * Fails when test-only routes (`src/routes/(test)/`) reached an artefact built without
 * `TINGBOK_TEST_ROUTES=1`, such as the runtime image. Their code is folded away in such builds;
 * what is left of them answers 404. Source maps hold the original source text, not code, and are
 * not checked.
 * Usage: node scripts/check-no-test-routes.ts <directory>...
 */
import { type Finding, findMarkers } from "./check-no-mock.ts";

/** Strings that only test-only route code contains. */
export const TEST_ROUTE_MARKERS = ["tingbok-test-route"] as const;

export function findTestRouteCode(root: string): Finding[] {
	return findMarkers(root, TEST_ROUTE_MARKERS, {
		skipContent: (name) => name.endsWith(".map"),
	});
}

if (import.meta.main) {
	const roots = process.argv.slice(2);
	if (roots.length === 0) {
		console.error("Usage: node scripts/check-no-test-routes.ts <directory>...");
		process.exit(2);
	}
	const findings = roots.flatMap(findTestRouteCode);
	for (const finding of findings) {
		console.error(
			`::error::Test-only route code in a production artefact: ${finding.path} (${finding.in} contains "${finding.marker}")`,
		);
	}
	if (findings.length > 0) process.exit(1);
	console.log(`No test-only route code in ${roots.join(", ")}.`);
}
