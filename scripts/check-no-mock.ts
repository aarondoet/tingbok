/**
 * Fails when development-only mock code reached a production artefact: the app build (`build/`) or
 * the files of the runtime image (`/app`). Looks at file and directory names and at file contents;
 * symbolic links are reported by name and never followed. The root's package.json and
 * package-lock.json are manifests, not code: they name the mock's workspace and npm script, so their
 * contents are not checked.
 * Usage: node scripts/check-no-mock.ts <directory>...
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Strings that only the mock OIDC provider (tools/mock-oidc) contains. */
export const MOCK_MARKERS = [
	"mock-oidc",
	"MOCK_OIDC",
	"Mock identity provider",
] as const;

/** Root files whose contents are not checked (see above). */
const ROOT_MANIFESTS = new Set(["package.json", "package-lock.json"]);

export type Finding = { path: string; marker: string; in: "name" | "content" };

export type ScanOptions = {
	/** File names whose contents are not checked (names are still checked). */
	skipContent?: (name: string, depth: number) => boolean;
};

/** Finds the markers in the file and directory names and file contents under `root`. */
export function findMarkers(
	root: string,
	markers: readonly string[],
	{ skipContent = () => false }: ScanOptions = {},
): Finding[] {
	const findings: Finding[] = [];
	const visit = (path: string, name: string, depth: number) => {
		const nameMarker = markers.find((marker) => name.includes(marker));
		if (nameMarker) findings.push({ path, marker: nameMarker, in: "name" });
		const stat = lstatSync(path);
		if (stat.isDirectory()) {
			for (const entry of readdirSync(path))
				visit(join(path, entry), entry, depth + 1);
		} else if (stat.isFile() && !skipContent(name, depth)) {
			const content = readFileSync(path).toString("latin1");
			const marker = markers.find((marker) => content.includes(marker));
			if (marker) findings.push({ path, marker, in: "content" });
		}
	};
	visit(root, "", 0);
	return findings;
}

export function findMockCode(root: string): Finding[] {
	return findMarkers(root, MOCK_MARKERS, {
		skipContent: (name, depth) => depth === 1 && ROOT_MANIFESTS.has(name),
	});
}

if (import.meta.main) {
	const roots = process.argv.slice(2);
	if (roots.length === 0) {
		console.error("Usage: node scripts/check-no-mock.ts <directory>...");
		process.exit(2);
	}
	const findings = roots.flatMap(findMockCode);
	for (const finding of findings) {
		console.error(
			`::error::Mock code in a production artefact: ${finding.path} (${finding.in} contains "${finding.marker}")`,
		);
	}
	if (findings.length > 0) process.exit(1);
	console.log(`No mock code in ${roots.join(", ")}.`);
}
