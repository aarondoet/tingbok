/**
 * Compiles the SDK's component texts (`messages/`, ADR 0044) into `dist/catalogue/`, with the
 * message runtime that the package ships in `dist/i18n/`. The host's compiler does the work, so the
 * generated modules are the same ones the application uses; only their imports differ. The testkit's
 * Vite preset resolves `virtual:i18n/m/<key>` to this catalogue, so an external plugin renders the
 * components without any host file.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../../../src/lib/i18n/compiler/compile.ts";
import {
	CORE_PATHS,
	formatDiagnostic,
	readSource,
	writeGenerated,
} from "../../../src/lib/i18n/compiler/fs.ts";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const REPOSITORY = fileURLToPath(new URL("../../..", import.meta.url));
/** The catalogue's modules sit in `dist/catalogue/m/`, the runtime in `dist/i18n/`. */
const SHIPPED = {
	runtimeImport: "../../i18n/runtime.js",
	localesImport: "../i18n/locales.js",
};

export function buildCatalogue(packageDir: string, root: string): string[] {
	const source = readSource(root, { id: 0, messages: CORE_PATHS.sdkMessages });
	const result = compile([source], SHIPPED);
	const errors = result.diagnostics.filter((d) => d.level === "error");
	if (errors.length > 0) {
		throw new Error(errors.map((d) => formatDiagnostic(d, root)).join("\n"));
	}
	const { written } = writeGenerated(
		join(packageDir, "dist", "catalogue"),
		result.files,
	);
	return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const written = buildCatalogue(PACKAGE_DIR, REPOSITORY);
	console.log(`build-catalogue: ${written.length} module(s) written`);
}
