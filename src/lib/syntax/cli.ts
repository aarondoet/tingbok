/*
 * The lint command line: `npm run cli -- lint <file> [--meeting-type <file.json>] [--json]`.
 *
 * It reads one protocol, parses it in full and lints it with the core rules. The core registry has
 * no plugins, so a fence of a plugin's block type is reported as `core/unknown-block`. The
 * meeting type is optional: without `--meeting-type` the front matter is not checked against a
 * schema, as the lint engine does for a protocol without a meeting type.
 *
 * Exit codes follow the severity of the diagnostics: 0 when no unsuppressed `error` or
 * `critical` diagnostic is reported (`info` and `warn` never block publishing), 1 when one is, and
 * 2 for a usage or read error.
 *
 * Node only: the app never imports this module. `scripts/cli.ts` wires it to the process; the
 * input and output are parameters here, so that the module is tested without a process.
 */
import { parseArgs } from "node:util";
import type { Diagnostic } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import * as messages from "#lib/i18n/generated/m/index.js";
import { getTimezone } from "#lib/time/timezone.ts";
import { blocksPublish } from "./diagnostics.ts";
import { FIELD_KINDS, type MeetingTypeDefinition } from "./frontmatter.ts";
import { type LintOptions, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry } from "./registry.ts";

/** The reading and writing the command needs; the process provides them in `scripts/cli.ts`. */
export interface CliIo {
	/** The text of a file; throws when it cannot be read. */
	readonly readFile: (path: string) => string;
	/** One line of the standard output. */
	readonly out: (line: string) => void;
	/** One line of the standard error. */
	readonly err: (line: string) => void;
}

export const EXIT_OK = 0;
export const EXIT_BLOCKED = 1;
export const EXIT_USAGE = 2;

const USAGE = [
	"usage: npm run cli -- lint <file> [--meeting-type <file.json>] [--json]",
	"",
	"  lint          lint a protocol and print its diagnostics",
	"  --meeting-type  the meeting type as JSON, for the front-matter schema check",
	"  --json        print one JSON object instead of one line per diagnostic",
	"",
	"exit codes: 0 nothing blocks publishing, 1 an error or critical diagnostic, 2 usage or read error",
];

/** The shape of a meeting type file: the fields the front matter is checked against. */
const label = v.record(v.string(), v.string());
const meetingTypeSchema = v.object({
	short: v.string(),
	fields: v.array(
		v.object({
			key: v.string(),
			label,
			kind: v.picklist(FIELD_KINDS),
			required: v.boolean(),
			options: v.optional(v.array(v.object({ value: v.string(), label }))),
			default: v.optional(v.unknown()),
		}),
	),
});

/** A message as a function of its inputs and locale, as the generated modules export it. */
type Message = (
	inputs: Record<string, unknown>,
	options: { locale: string },
) => string;

const catalogue = messages as unknown as Record<string, Message>;

/** The text of a diagnostic, in English. */
function textOf(diagnostic: Diagnostic): string {
	const message = catalogue[diagnostic.message.key] as Message;
	return message(diagnostic.message.inputs, { locale: "en" });
}

/** Reads a meeting type file; the message says why it is not usable. */
function readMeetingType(
	io: CliIo,
	path: string,
): MeetingTypeDefinition | undefined {
	let data: unknown;
	try {
		data = JSON.parse(io.readFile(path));
	} catch (error) {
		io.err(`cannot read the meeting type ${path}: ${reasonOf(error)}`);
		return undefined;
	}
	const parsed = v.safeParse(meetingTypeSchema, data);
	if (!parsed.success) {
		const problems = parsed.issues.map((issue) => issue.message).join("; ");
		io.err(`the meeting type ${path} is not valid: ${problems}`);
		return undefined;
	}
	return parsed.output as MeetingTypeDefinition;
}

function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Runs the command with the given arguments (without the program name); resolves to the exit code. */
/** The options of the command, typed by their literal definitions. */
function parseCommandLine(argv: readonly string[]) {
	return parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			"meeting-type": { type: "string" },
			json: { type: "boolean", default: false },
			help: { type: "boolean", short: "h", default: false },
		},
	});
}

export async function runCli(
	argv: readonly string[],
	io: CliIo,
): Promise<number> {
	let parsed: ReturnType<typeof parseCommandLine>;
	try {
		parsed = parseCommandLine(argv);
	} catch (error) {
		io.err(reasonOf(error));
		USAGE.forEach((line) => io.err(line));
		return EXIT_USAGE;
	}
	const { values, positionals } = parsed;
	if (values.help) {
		USAGE.forEach((line) => io.out(line));
		return EXIT_OK;
	}
	const [command, file, ...extra] = positionals;
	if (command !== "lint" || file === undefined || extra.length > 0) {
		USAGE.forEach((line) => io.err(line));
		return EXIT_USAGE;
	}

	let text: string;
	try {
		text = io.readFile(file);
	} catch (error) {
		io.err(`cannot read ${file}: ${reasonOf(error)}`);
		return EXIT_USAGE;
	}

	const meetingTypePath = values["meeting-type"];
	let meetingType: MeetingTypeDefinition | undefined;
	if (meetingTypePath !== undefined) {
		meetingType = readMeetingType(io, meetingTypePath);
		if (meetingType === undefined) {
			return EXIT_USAGE;
		}
	}

	const registry = createSyntaxRegistry([]);
	const options: LintOptions = {
		registry,
		context: {
			locale: "en",
			timeZone: await getTimezone(),
			directory: [],
			attendees: [],
			earlierOccurrences: [],
			attachments: [],
		},
		...(meetingType === undefined ? {} : { meetingType }),
	};
	const diagnostics = lintRoot(
		parse(text, registry.parseOptions),
		text,
		options,
	);

	if (values.json) {
		io.out(
			JSON.stringify(
				{
					file,
					diagnostics: diagnostics.map((d) => ({
						ruleId: d.ruleId,
						level: d.level,
						startLine: d.anchor.startLine,
						endLine: d.anchor.endLine,
						text: textOf(d),
					})),
				},
				null,
				"\t",
			),
		);
	} else {
		for (const d of diagnostics) {
			io.out(
				`${file}:${d.anchor.startLine}: ${d.level}: ${textOf(d)} [${d.ruleId}]`,
			);
		}
	}

	const blocking = diagnostics.some(blocksPublish);
	return blocking ? EXIT_BLOCKED : EXIT_OK;
}
