/**
 * Compiles core's message catalogues (`messages/*.json`) into `src/lib/i18n/generated`, so that
 * type checking works without Vite. The dev server and the build do the same on their own.
 * Usage: node scripts/i18n-gen.ts
 */
import { formatDiagnostic, generateCore } from "../src/lib/i18n/compiler/fs.ts";

const root = process.cwd();
const result = generateCore(root);
for (const d of result.diagnostics) console.error(formatDiagnostic(d, root));
if (result.diagnostics.some((d) => d.level === "error")) process.exit(1);
console.log(
	`i18n:gen: ${result.files.size} files (${result.written.length} written, ${result.removed.length} removed).`,
);
