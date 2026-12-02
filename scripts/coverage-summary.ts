/**
 * Prints a coverage-summary.json (Vitest's `json-summary` reporter) as a Markdown table,
 * for the CI job summary. Usage: node scripts/coverage-summary.ts coverage/coverage-summary.json
 */
import { readFileSync } from "node:fs";

type Metric = { total: number; covered: number; pct: number };
type Summary = Record<
	"lines" | "statements" | "functions" | "branches",
	Metric
>;

export function coverageMarkdown(total: Summary): string {
	const rows = (["statements", "branches", "functions", "lines"] as const).map(
		(key) => {
			const { covered, total: all, pct } = total[key];
			const mark = pct === 100 ? "✅" : "❌";
			return `| ${key} | ${covered} / ${all} | ${pct}% ${mark} |`;
		},
	);
	return [
		"### Coverage",
		"",
		"| Metric | Covered | Percent |",
		"| --- | --- | --- |",
		...rows,
		"",
	].join("\n");
}

if (import.meta.main) {
	const file = process.argv[2] ?? "coverage/coverage-summary.json";
	const { total } = JSON.parse(readFileSync(file, "utf8")) as {
		total: Summary;
	};
	process.stdout.write(coverageMarkdown(total));
}
