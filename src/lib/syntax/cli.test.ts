/*
 * The lint command line: its arguments, its exit codes (which follow the severity of the
 * diagnostics), its two output forms and the meeting type file it may read.
 */
import { describe, expect, it } from "vitest";
import {
	type CliIo,
	EXIT_BLOCKED,
	EXIT_OK,
	EXIT_USAGE,
	runCli,
} from "./cli.ts";

const CLEAN = "---\ndate: 2026-11-14 18:00\n---\n\n## Opening\n\nWe met.\n";
const WARN =
	"---\ndate: 2026-11-14 18:00\n---\n\n## Plans\n\n- [ ] Item {#A-1 wibble}\n";
const ERROR = "---\ndate: [2026-11-14\n---\n\nThe front matter is broken.\n";
const CRITICAL =
	"---\ndate: 2026-11-14 18:00\n---\n\n```todo\nNo such block.\n```\n";
const DUPLICATE =
	"---\ndate: 2026-11-14 18:00\n---\n\n- [ ] One {#T-1}\n- [ ] Two {#T-1}\n";
const MEETING_TYPE = JSON.stringify({
	short: "BM",
	fields: [
		{
			key: "chair",
			label: { en: "Chair" },
			kind: "person",
			required: true,
		},
	],
});

/** A fake of the process: the files it can read, and the lines it writes. */
function fakeIo(files: Record<string, string>) {
	const out: string[] = [];
	const err: string[] = [];
	const io: CliIo = {
		readFile: (path) => {
			if (path === "throws-a-string") {
				throw "not an error object";
			}
			if (!(path in files)) {
				throw new Error(`ENOENT: ${path}`);
			}
			return files[path] as string;
		},
		out: (line) => out.push(line),
		err: (line) => err.push(line),
	};
	return { io, out, err };
}

describe("the lint command: arguments", () => {
	it("prints the usage on standard error and exits 2 without a command", async () => {
		const { io, out, err } = fakeIo({});
		expect(await runCli([], io)).toBe(EXIT_USAGE);
		expect(out).toEqual([]);
		expect(err[0]).toMatch(/^usage: npm run cli -- lint/);
	});

	it("exits 2 for a command it does not know", async () => {
		const { io, err } = fakeIo({});
		expect(await runCli(["check", "a.md"], io)).toBe(EXIT_USAGE);
		expect(err[0]).toMatch(/^usage:/);
	});

	it("exits 2 when more than one file is given", async () => {
		const { io } = fakeIo({ "a.md": CLEAN, "b.md": CLEAN });
		expect(await runCli(["lint", "a.md", "b.md"], io)).toBe(EXIT_USAGE);
	});

	it("exits 2 for an option it does not know, and says why", async () => {
		const { io, err } = fakeIo({ "a.md": CLEAN });
		expect(await runCli(["lint", "a.md", "--bogus"], io)).toBe(EXIT_USAGE);
		expect(err[0]).toMatch(/--bogus/);
	});

	it("prints the usage on standard output for --help and exits 0", async () => {
		const { io, out, err } = fakeIo({});
		expect(await runCli(["lint", "--help"], io)).toBe(EXIT_OK);
		expect(out[0]).toMatch(/^usage: npm run cli -- lint/);
		expect(err).toEqual([]);
	});

	it("exits 2 with the reason when the protocol cannot be read", async () => {
		const { io, err } = fakeIo({});
		expect(await runCli(["lint", "missing.md"], io)).toBe(EXIT_USAGE);
		expect(err).toEqual([
			expect.stringMatching(/^cannot read missing\.md: ENOENT/),
		]);
	});

	it("says what a file that is not an error object failed with", async () => {
		const { io, err } = fakeIo({});
		expect(await runCli(["lint", "throws-a-string"], io)).toBe(EXIT_USAGE);
		expect(err).toEqual(["cannot read throws-a-string: not an error object"]);
	});
});

describe("the lint command: exit codes follow the severity", () => {
	it("exits 0 and prints nothing for a clean protocol", async () => {
		const { io, out } = fakeIo({ "a.md": CLEAN });
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_OK);
		expect(out).toEqual([]);
	});

	it("exits 0 for a warning, and prints it with its line and rule", async () => {
		const { io, out } = fakeIo({ "a.md": WARN });
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_OK);
		expect(out).toEqual([
			expect.stringMatching(/^a\.md:7: warn: .+ \[core\/unknown-flag\]$/),
		]);
	});

	it("exits 1 for an error, which blocks publishing", async () => {
		const { io, out } = fakeIo({ "a.md": ERROR });
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_BLOCKED);
		expect(out).toEqual([
			expect.stringMatching(/^a\.md:1: error: .+ \[core\/schema-invalid\]$/),
		]);
	});

	it("exits 0 for an error that a suppression with a reason ignores, and still prints it", async () => {
		const long = "x".repeat(201);
		const suppressed = `---\ndate: 2026-11-14 18:00\n---\n\n## Plans {title="${long}"} <!-- lint-ignore core/schema-invalid reason="long on purpose" -->\n`;
		const { io, out } = fakeIo({ "a.md": suppressed });
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_OK);
		expect(out).toEqual([
			expect.stringMatching(/^a\.md:5: error: .+ \[core\/schema-invalid\]$/),
		]);
	});

	it("exits 1 for a critical diagnostic", async () => {
		const { io, out } = fakeIo({ "a.md": CRITICAL });
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_BLOCKED);
		expect(out).toEqual([
			expect.stringMatching(/^a\.md:5: critical: .+ \[core\/unknown-block\]$/),
		]);
	});

	it("exits 1 when a blocking diagnostic comes with warnings", async () => {
		const { io, out } = fakeIo({
			"a.md":
				"---\ndate: 2026-11-14 18:00\n---\n\n## Plans\n\n- [ ] Item {#A-1 wibble}\n\n```todo\nNo such block.\n```\n",
		});
		expect(await runCli(["lint", "a.md"], io)).toBe(EXIT_BLOCKED);
		expect(out.map((line) => line.split(": ")[1])).toEqual([
			"warn",
			"critical",
		]);
	});
});

describe("the lint command: the JSON output", () => {
	it("prints one object with the diagnostics, their lines and their text", async () => {
		const { io, out } = fakeIo({ "a.md": DUPLICATE });
		expect(await runCli(["lint", "a.md", "--json"], io)).toBe(EXIT_BLOCKED);
		expect(out).toHaveLength(1);
		const report = JSON.parse(out[0] as string);
		expect(report).toEqual({
			file: "a.md",
			diagnostics: [
				{
					ruleId: "core/duplicate-id",
					level: "critical",
					startLine: 6,
					endLine: 6,
					text: expect.any(String),
				},
			],
		});
	});

	it("prints an empty list for a clean protocol", async () => {
		const { io, out } = fakeIo({ "a.md": CLEAN });
		expect(await runCli(["lint", "a.md", "--json"], io)).toBe(EXIT_OK);
		expect(JSON.parse(out[0] as string)).toEqual({
			file: "a.md",
			diagnostics: [],
		});
	});
});

describe("the lint command: the meeting type", () => {
	it("checks the front matter against the meeting type it is given", async () => {
		const { io, out } = fakeIo({ "a.md": CLEAN, "bm.json": MEETING_TYPE });
		expect(
			await runCli(["lint", "a.md", "--meeting-type", "bm.json"], io),
		).toBe(EXIT_BLOCKED);
		expect(out).toEqual([
			expect.stringMatching(/^a\.md:1: error: .+ \[core\/schema-invalid\]$/),
		]);
	});

	it("accepts a front matter that the meeting type allows", async () => {
		const withChair = `${CLEAN.replace("date:", 'chair: "@anna"\ndate:')}`;
		const { io, out } = fakeIo({ "a.md": withChair, "bm.json": MEETING_TYPE });
		expect(
			await runCli(["lint", "a.md", "--meeting-type", "bm.json"], io),
		).toBe(EXIT_OK);
		expect(out).toEqual([]);
	});

	it("exits 2 when the meeting type file cannot be read", async () => {
		const { io, err } = fakeIo({ "a.md": CLEAN });
		expect(
			await runCli(["lint", "a.md", "--meeting-type", "gone.json"], io),
		).toBe(EXIT_USAGE);
		expect(err).toEqual([
			expect.stringMatching(/^cannot read the meeting type gone\.json/),
		]);
	});

	it("exits 2 when the meeting type file is not JSON", async () => {
		const { io, err } = fakeIo({ "a.md": CLEAN, "bad.json": "{ not json" });
		expect(
			await runCli(["lint", "a.md", "--meeting-type", "bad.json"], io),
		).toBe(EXIT_USAGE);
		expect(err).toEqual([
			expect.stringMatching(/^cannot read the meeting type bad\.json/),
		]);
	});

	it("exits 2 with the problems when the meeting type has the wrong shape", async () => {
		const { io, err } = fakeIo({
			"a.md": CLEAN,
			"shape.json": JSON.stringify({
				short: "BM",
				fields: [{ key: "chair", kind: "nope" }],
			}),
		});
		expect(
			await runCli(["lint", "a.md", "--meeting-type", "shape.json"], io),
		).toBe(EXIT_USAGE);
		expect(err[0]).toMatch(/^the meeting type shape\.json is not valid: /);
	});
});
