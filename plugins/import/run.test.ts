import { beforeEach, expect, it } from "vitest";
import { TooLarge } from "./files.ts";
import { type Job, type Outcome, runImport } from "./run.ts";
import type { SourceAttachment } from "./source.ts";

type Protocol = Job["protocols"][number];
const protocol = (key: string, date: string, over: Partial<Protocol> = {}) => ({
	key,
	name: `${key}.md`,
	typeId: "t",
	date,
	text: `Text of ${key}`,
	attachments: [],
	missing: [],
	people: [],
	...over,
});
const attachment = (
	name: string,
	read = async (): Promise<Blob> => new Blob([name]),
): SourceAttachment => ({
	name,
	access: "public",
	mime: "text/plain",
	file: { path: name, read },
});

/** What was asked of the server, in order. */
let calls: string[] = [];
let sent: FormData[] = [];
/** The calls that fail, with what they fail with. */
let failing: Record<string, unknown> = {};
let statuses: Record<string, number> = {};
let outcomes: readonly Outcome[] = [];
beforeEach(() => {
	calls = [];
	sent = [];
	failing = {};
	statuses = {};
	outcomes = [];
});

const call = <T>(name: string, answer: T) => {
	calls.push(name);
	if (name in failing) return Promise.reject(failing[name] as Error);
	return Promise.resolve(answer);
};
const connection = {
	actions: {
		begin: ({ keys }: { keys: string[] }) =>
			call(`begin ${keys.join()}`, { batchId: "b" }),
		create: ({ key }: { key: string }) =>
			call(`create ${key}`, { path: `/protocols/${key}` }),
		write: ({ key }: { key: string }) =>
			call(`write ${key}`, { leftOut: key === "a" ? ["P-1"] : [] }),
		finish: ({ key, to }: { key: string; to: string }) =>
			call(`finish ${key} ${to}`, {}),
	},
	fetch: (async (path: string, { body }: { body: FormData }) => {
		expect(path).toBe("/api/v1/plugins/tingbok/import/attachments");
		sent.push(body);
		const name = String(body.get("name"));
		return new Response("{}", {
			status: await call(`send ${name}`, statuses[name] ?? 200),
		});
	}) as unknown as typeof fetch,
};
const run = (protocols: Protocol[]) =>
	runImport(
		{ protocols, keys: ["a", "z"], people: [], to: "draft", attachmentMax: 9 },
		connection,
		(changed) => {
			outcomes = changed;
		},
	);

it("creates every protocol, the oldest first, before it writes any text", async () => {
	await run([
		protocol("b", "2026-02-01"),
		protocol("a", "2026-01-01 10:00", {
			attachments: [attachment("one.txt")],
			missing: ["gone.pdf"],
		}),
	]);
	expect(calls).toEqual([
		"begin a,z",
		"create a",
		"create b",
		"write a",
		"send one.txt",
		"finish a draft",
		"write b",
		"finish b draft",
	]);
	expect(outcomes).toEqual([
		{
			key: "a",
			name: "a.md",
			state: "done",
			path: "/protocols/a",
			leftOut: ["P-1"],
			skipped: [{ name: "gone.pdf", reason: "missing" }],
		},
		{
			key: "b",
			name: "b.md",
			state: "done",
			path: "/protocols/b",
			leftOut: [],
			skipped: [],
		},
	]);
	const [form] = sent;
	expect([form!.get("key"), form!.get("access")]).toEqual(["a", "public"]);
	const file = form!.get("file") as File;
	expect([file.name, file.type, await file.text()]).toEqual([
		"one.txt",
		"text/plain",
		"one.txt",
	]);
});

it("goes on without an attachment that this instance does not take", async () => {
	statuses = { "big.txt": 413, "odd.exe": 409 };
	await run([
		protocol("a", "2026-01-01", {
			attachments: [
				attachment("huge.txt", () => Promise.reject(new TooLarge())),
				attachment("broken.txt", () => Promise.reject(new Error("cut off"))),
				attachment("big.txt"),
				attachment("odd.exe"),
				attachment("fine.txt"),
			],
		}),
	]);
	expect(outcomes[0]).toMatchObject({
		state: "done",
		skipped: [
			{ name: "huge.txt", reason: "too-large" },
			{ name: "broken.txt", reason: "missing" },
			{ name: "big.txt", reason: "too-large" },
			{ name: "odd.exe", reason: "refused" },
		],
	});
	expect(calls).toContain("send fine.txt");
});

it("leaves a protocol unfinished when the server fails, and goes on with the others", async () => {
	statuses = { "a.txt": 502, "b.txt": 403 };
	failing = {
		"create c": {
			body: { code: "action-refused", message: "No more this year" },
		},
		"write d": { body: { code: "internal", message: "Secret" } },
	};
	await run([
		protocol("a", "2026-01-01", { attachments: [attachment("a.txt")] }),
		protocol("b", "2026-01-02", { attachments: [attachment("b.txt")] }),
		protocol("c", "2026-01-03"),
		protocol("d", "2026-01-04"),
		protocol("e", "2026-01-05"),
	]);
	expect(
		outcomes.map(({ key, state, reason }) => [key, state, reason]),
	).toEqual([
		["a", "failed", undefined],
		["b", "failed", undefined],
		["c", "failed", "No more this year"],
		["d", "failed", undefined],
		["e", "done", undefined],
	]);
	expect(calls).not.toContain("write c");
	expect(calls).not.toContain("finish a draft");
});

it("fails as a whole when it cannot begin", async () => {
	failing = { "begin a,z": new Error("offline") };
	await expect(run([protocol("a", "2026-01-01")])).rejects.toThrow("offline");
	expect(outcomes).toMatchObject([{ state: "waiting" }]);
});
