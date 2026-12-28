import { describe, expect, it } from "vitest";
import { type SourceFile, TooLarge } from "./files.ts";
import { frontMatterOf, readSource } from "./source.ts";

const ID = "0198c000-0000-7000-8000-000000000001";
const TYPE = { id: "t-1", name: "Board meeting", shortName: "BM" };

const file = (path: string, content: string): SourceFile => ({
	path,
	read: async (limit) => {
		if (content.length > limit) throw new TooLarge(path);
		return new Blob([content]);
	},
});
const folder = (files: Record<string, string | object>) =>
	Object.entries(files).map(([path, content]) =>
		file(path, typeof content === "string" ? content : JSON.stringify(content)),
	);
const read = (...folders: Record<string, string | object>[]) =>
	readSource(folders.map(folder));

const manifest = (over: object = {}, protocol: object = {}) => ({
	format: "tingbok-protocol",
	formatVersion: 1,
	protocol: {
		id: ID,
		slug: "bm-2026-01-05",
		type: TYPE,
		date: "2026-01-05 18:30",
		...protocol,
	},
	texts: [
		{ version: "public", path: "protocol.public.md" },
		{ version: "internal", path: "protocol.internal.md" },
	],
	attachments: [],
	...over,
});
const TEXT = '---\nattendees: ["P-1", { "guest": "Dana", "id": "P-2" }]\n---\n';
const exported = (over?: object, protocol?: object) => ({
	"manifest.json": manifest(over, protocol),
	"protocol.public.md": "Public",
	"protocol.internal.md": TEXT,
});
const within = (at: string, files: Record<string, string | object>) =>
	Object.fromEntries(
		Object.entries(files).map(([path, content]) => [at + path, content]),
	);
const instance = (people?: string, over: object = {}) => ({
	"manifest.json": {
		format: "tingbok-instance",
		formatVersion: 1,
		datasets:
			people === undefined
				? []
				: [{ key: "builtin:people/people", path: "data/people.jsonl" }],
		...over,
	},
	...(people === undefined ? {} : { "data/people.jsonl": people }),
	...within("protocols/bm-1/", exported()),
});

describe("the protocols of an export", () => {
	it("come with the internal version, their type, their files and their people", async () => {
		const { protocols, problems, people } = await read({
			...exported({
				attachments: [
					{
						name: "plan.pdf",
						access: "public",
						mime: "application/pdf",
						path: "attachments/plan.pdf",
					},
					{ name: "a.png", access: "internal", mime: "image/png", path: null },
					{ name: "b.png", access: "internal", mime: "image/png", path: "b" },
				],
			}),
			"attachments/plan.pdf": "PDF",
		});
		expect(problems).toEqual([]);
		expect(people).toEqual(new Map());
		expect(protocols).toEqual([
			{
				key: `protocol:${ID}`,
				name: "bm-2026-01-05",
				type: TYPE,
				date: "2026-01-05 18:30",
				text: TEXT,
				attachments: [
					{
						name: "plan.pdf",
						access: "public",
						mime: "application/pdf",
						file: expect.objectContaining({ path: "attachments/plan.pdf" }),
					},
				],
				missing: ["a.png", "b.png"],
				people: [{ id: "P-1" }, { id: "P-2", name: "Dana" }],
			},
		]);
	});

	it("come with the public version when there is no other", async () => {
		const { protocols } = await read({
			"x/manifest.json": manifest({
				texts: [{ version: "public", path: "protocol.public.md" }],
			}),
			"x/protocol.public.md": "\uFEFFPublic\r\ntext\r",
		});
		expect(protocols.map(({ text }) => text)).toEqual(["Public\ntext\n"]);
	});

	it("count once, however often the files have them", async () => {
		const { protocols } = await read(exported(), exported());
		expect(protocols).toHaveLength(1);
	});

	it("are a problem when something is wrong with them", async () => {
		const reasonFor = async (files: Record<string, string | object>) => {
			const { protocols, problems } = await read(files);
			expect(protocols).toEqual([]);
			return problems.map(({ reason }) => reason);
		};
		expect(await reasonFor(exported({ formatVersion: 2 }))).toEqual(["newer"]);
		expect(await reasonFor(exported({ attachments: "none" }))).toEqual([
			"damaged",
		]);
		expect(await reasonFor(exported({ texts: [] }))).toEqual(["damaged"]);
		expect(await reasonFor({ "manifest.json": manifest() })).toEqual([
			"damaged",
		]);
		expect(await reasonFor(exported({}, { id: "../x" }))).toEqual(["damaged"]);
		expect(await reasonFor(exported({}, { date: "soon" }))).toEqual([
			"damaged",
		]);
		expect(
			await reasonFor({
				...exported(),
				"protocol.internal.md": "x".repeat(400_000),
			}),
		).toEqual(["too-long"]);
		expect(
			await reasonFor({
				...exported(),
				"protocol.internal.md": "---\n- [\n---",
			}),
		).toEqual(["front-matter"]);
	});
});

describe("the export of an instance", () => {
	const PEOPLE = [
		{ id: "P-1", data: { handle: "ada", displayName: "Ada Adler" } },
		{ id: "P-2", data: { handle: null, displayName: "Ben" } },
		{
			id: "P-3",
			data: { handle: "old", displayName: "Old", mergedInto: "P-1" },
		},
		{ id: "P-4", data: { handle: "lost", mergedInto: "P-99" } },
		{ id: "P-5", data: {} },
	]
		.map((record) => JSON.stringify(record))
		.join("\n");

	it("says who the people are, also for somebody who was merged", async () => {
		const { protocols, people, problems } = await read(
			within("unpacked/", instance(`${PEOPLE}\n`)),
		);
		expect(problems).toEqual([]);
		expect(protocols.map(({ key }) => key)).toEqual([`protocol:${ID}`]);
		expect([...people]).toEqual([
			["P-1", { handle: "ada", name: "Ada Adler" }],
			["P-2", { name: "Ben" }],
			["P-3", { handle: "ada", name: "Ada Adler" }],
			["P-4", { handle: "lost" }],
			["P-5", {}],
		]);
	});

	it("needs no people", async () => {
		const { protocols, people, problems } = await read(instance());
		expect([protocols.length, people.size, problems]).toEqual([1, 0, []]);
	});

	it("still gives its protocols when its people cannot be read", async () => {
		for (const files of [
			instance("{ broken"),
			{ ...instance(), "manifest.json": instance("")["manifest.json"] },
		]) {
			const { protocols, problems } = await read(files);
			expect(protocols).toHaveLength(1);
			expect(problems).toEqual([{ path: "manifest.json", reason: "damaged" }]);
		}
	});

	it("is left out with all its protocols when it is newer, or the second one", async () => {
		expect(await read(instance("", { formatVersion: 2 }))).toEqual({
			protocols: [],
			people: new Map(),
			problems: [{ path: "manifest.json", reason: "newer" }],
		});
		const other = "0198c000-0000-7000-8000-000000000002";
		const { protocols, problems } = await read(
			instance(PEOPLE),
			within("b/", {
				...instance(PEOPLE),
				...within("protocols/bm-1/", exported({}, { id: other })),
			}),
		);
		expect(protocols.map(({ key }) => key)).toEqual([`protocol:${ID}`]);
		expect(problems).toEqual([
			{ path: "b/manifest.json", reason: "second-instance" },
		]);
	});

	it("is damaged when its manifest is", async () => {
		const { problems } = await read(instance("", { datasets: 1 }));
		expect(problems).toEqual([{ path: "manifest.json", reason: "damaged" }]);
	});
});

describe("minutes from elsewhere", () => {
	it("have the date of their front matter, else of their name, else none", async () => {
		const { protocols } = await read({
			"a.md": "---\ndate: 2026-01-05\n---\nOne",
			"b/2026-02-06 Board.MD": "Two",
			"c.md": "Three",
		});
		expect(protocols.map(({ name, date, type }) => [name, date, type])).toEqual(
			[
				["a.md", "2026-01-05", undefined],
				["b/2026-02-06 Board.MD", "2026-02-06", undefined],
				["c.md", undefined, undefined],
			],
		);
		expect(protocols[2]!.key).toMatch(/^file:[0-9a-f]{64}$/);
	});

	it("bring the files they link to, each under a name of its own", async () => {
		const { protocols } = await read({
			"2026/minutes.md": [
				"![](img/plan.png) and [the plan](<img/plan.png>)",
				"[Other](../old/plan.png), [Notes](./my%20notes.unknown)",
				"[Minutes](other.md) [Web](https://example.org/a.png) [Top](#top)",
				"[Gone](gone.pdf) [Root](/a.png) [Bad](%zz.png) [Bare](README) [Old](../old/README)",
			].join("\n"),
			"2026/other.md": "Other",
			"2026/img/plan.png": "1",
			"2026/my notes.unknown": "3",
			"2026/README": "4",
			"old/plan.png": "2",
			"old/README": "5",
		});
		const [minutes] = protocols;
		expect(minutes!.text).toBe(
			[
				"![](plan.png) and [the plan](plan.png)",
				"[Other](plan-2.png), [Notes](my%20notes.unknown)",
				"[Minutes](other.md) [Web](https://example.org/a.png) [Top](#top)",
				"[Gone](gone.pdf) [Root](/a.png) [Bad](%zz.png) [Bare](README) [Old](README-2)",
			].join("\n"),
		);
		expect(
			minutes!.attachments.map(({ name, access, mime, file }) => [
				name,
				access,
				mime,
				file.path,
			]),
		).toEqual([
			["plan.png", "internal", "image/png", "2026/img/plan.png"],
			["plan-2.png", "internal", "image/png", "old/plan.png"],
			[
				"my notes.unknown",
				"internal",
				"application/octet-stream",
				"2026/my notes.unknown",
			],
			["README", "internal", "application/octet-stream", "2026/README"],
			["README-2", "internal", "application/octet-stream", "old/README"],
		]);
	});

	it("are found beside a manifest of another program", async () => {
		const { protocols, problems } = await read({
			"manifest.json": { name: "app" },
			"x/manifest.json": "no json",
			"notes.md": "Notes",
			"picture.png": "1",
		});
		expect(protocols).toHaveLength(1);
		expect(problems).toEqual([]);
	});

	it("are a problem when they cannot be read", async () => {
		const { protocols, problems } = await readSource([
			[
				file("long.md", "x".repeat(400_000)),
				file("list.md", "---\n- a\n---\n"),
				{
					path: "cut.md",
					read: () => Promise.reject(new Error("The archive ends early")),
				},
			],
		]);
		expect(protocols).toEqual([]);
		expect(problems).toEqual([
			{ path: "long.md", reason: "too-long" },
			{ path: "list.md", reason: "front-matter" },
			{ path: "cut.md", reason: "damaged" },
		]);
	});
});

it("reads front matter only at the very beginning", () => {
	expect(frontMatterOf("---\ntitle: A\n---")).toEqual({ title: "A" });
	expect(frontMatterOf("---\n---\nText")).toEqual({});
	expect(frontMatterOf("---\n# nothing\n---\nText")).toEqual({});
	expect(frontMatterOf("Text\n---\ntitle: A\n---\n")).toEqual({});
});
