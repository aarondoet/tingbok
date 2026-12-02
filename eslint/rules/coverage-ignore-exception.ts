import type { Rule } from "eslint";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

interface Options {
	/** The file that lists every coverage exception, relative to the working directory. */
	exceptionsFile?: string;
}

/** Coverage hints understood by Vitest's v8 provider (and the istanbul/c8 spellings it accepts). */
const HINT = /^\s*(?:@preserve\s+)?(?:v8|c8|istanbul)\s+ignore\b/;
/** The reason follows the hint after ` -- `, e.g. `v8 ignore next -- unreachable: exhaustive switch`. */
const REASON = /\s--[^\S\n]*\S/;

function listedFiles(path: string): string {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return "";
	}
}

const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Inline coverage-ignore comments need a reason and an entry in COVERAGE_EXCEPTIONS.md.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptionsFile: { type: "string" } },
				additionalProperties: false,
			},
		],
		messages: {
			missingReason:
				"A coverage-ignore comment needs a reason after ` -- ` (e.g. `/* v8 ignore next -- <reason> */`).",
			notListed:
				"Coverage-ignore comments are allowed only in files listed in {{file}}; add `{{path}}` with the reason there.",
		},
	},
	create(context) {
		const options = (context.options[0] ?? {}) as Options;
		const exceptionsFile = options.exceptionsFile ?? "COVERAGE_EXCEPTIONS.md";
		const path = relative(context.cwd, context.filename).split(sep).join("/");
		return {
			Program() {
				const hints = context.sourceCode
					.getAllComments()
					.filter((comment) => HINT.test(comment.value));
				if (hints.length === 0) return;
				const listed = listedFiles(
					resolve(context.cwd, exceptionsFile),
				).includes(`\`${path}\``);
				for (const comment of hints) {
					if (!REASON.test(comment.value)) {
						context.report({ loc: comment.loc!, messageId: "missingReason" });
					} else if (!listed) {
						context.report({
							loc: comment.loc!,
							messageId: "notListed",
							data: { file: exceptionsFile, path },
						});
					}
				}
			},
		};
	},
};

export default rule;
