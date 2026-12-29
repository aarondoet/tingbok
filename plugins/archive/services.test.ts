import type { OutboundHttp } from "@tingbok/plugin-sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
	startPaperless,
	startWebdav,
} from "../../tests/helpers/archive-service.ts";
import { refusalOf, refusedBy } from "./refusal.ts";
import {
	type Access,
	addressOf,
	type Delivery,
	serviceOf,
} from "./services.ts";

const http: OutboundHttp = {
	fetch: (url, init) => fetch(url, init),
};
const pdf = (text: string) => new TextEncoder().encode(`%PDF ${text}`);
const FIRST = pdf("first");
const SECOND = pdf("second");

const delivery = (more: Partial<Delivery> = {}): Delivery => ({
	bytes: FIRST,
	base: "Board/2027/2027-01-05 Board",
	date: "2027-01-05",
	correction: "keep",
	tags: [],
	correspondent: "",
	documentType: "",
	current: null,
	place: null,
	task: null,
	earlier: 0,
	...more,
});

it("takes addresses that a request can go to", () => {
	expect(
		[
			"https://cloud.example.org/dav/Minutes",
			"http://10.0.0.2:8000/?a=1#b",
			"cloud",
			"ftp://example.org",
			"https://ada:pw@example.org/",
			"https://ada@example.org/",
			"https://:pw@example.org/",
		].map(addressOf),
	).toEqual([
		"https://cloud.example.org/dav/Minutes/",
		"http://10.0.0.2:8000/",
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
	]);
});

it("keeps the reason of a refusal, and nothing of an error's text", () => {
	const answer = (status: number, wait?: string) =>
		refusalOf(
			refusedBy(
				new Response(null, {
					status,
					...(wait === undefined ? {} : { headers: { "retry-after": wait } }),
				}),
			),
		);
	expect(answer(503, "120")).toEqual({
		problem: "status-503",
		waitSeconds: 120,
	});
	expect(answer(500)).toEqual({ problem: "status-500" });
	expect(answer(500, "tomorrow")).toEqual({ problem: "status-500" });
	expect(refusalOf(new Error("https://ada:pw@example.org"))).toEqual({
		problem: "unreachable",
	});
	expect(
		refusalOf(Object.assign(new Error("x"), { problem: "unresolved" })),
	).toEqual({ problem: "unresolved" });
});

describe("a WebDAV folder", async () => {
	const dav = await startWebdav();
	afterAll(() => dav.close());
	const access: Access = {
		kind: "webdav",
		address: dav.url,
		login: "archive",
		secret: "secret",
	};
	const service = serviceOf(http, access);
	const paths = () => [...dav.files.keys()].toSorted();
	const PATH = "/dav/Board/2027/2027-01-05 Board.pdf";

	beforeEach(() => {
		dav.files.clear();
		dav.folders.clear();
		dav.folders.add("/dav/");
		dav.requests.length = 0;
	});

	it("gets its folders and the file, once", async () => {
		const place = "Board/2027/2027-01-05 Board.pdf";
		expect(await service.deliver(delivery())).toEqual({ place });
		expect(paths()).toEqual([PATH]);
		expect(dav.files.get(PATH)!.equals(FIRST)).toBe(true);
		// An attempt whose answer was lost.
		expect(await service.deliver(delivery())).toEqual({ place });
		expect(dav.requests.filter((line) => line.startsWith("PUT"))).toHaveLength(
			1,
		);
	});

	it("keeps the earlier file beside the corrected one", async () => {
		await service.deliver(delivery());
		const next = { bytes: SECOND, current: "x", earlier: 1 };
		expect(await service.deliver(delivery(next))).toEqual({
			place: "Board/2027/2027-01-05 Board v2.pdf",
		});
		expect(paths()).toEqual(["/dav/Board/2027/2027-01-05 Board v2.pdf", PATH]);
	});

	it("replaces its own file, and never one of somebody else", async () => {
		dav.folders.add("/dav/Board/").add("/dav/Board/2027/");
		dav.files.set(PATH, Buffer.from("something else"));
		const { place } = (await service.deliver(
			delivery({ correction: "replace" }),
		)) as { place: string };
		expect(place).toBe("Board/2027/2027-01-05 Board v2.pdf");
		expect(
			await service.deliver(
				delivery({
					bytes: SECOND,
					correction: "replace",
					current: place,
					earlier: 1,
				}),
			),
		).toEqual({ place });
		expect(dav.files.get(PATH)!.toString()).toBe("something else");
		expect(dav.files.get(`/dav/${place}`)!.equals(SECOND)).toBe(true);
		expect(paths()).toHaveLength(2);
	});

	it("gets a file back that is sent again, at its place", async () => {
		const { place } = (await service.deliver(delivery())) as { place: string };
		const again = delivery({ place, current: place });
		expect(await service.deliver(again)).toEqual({ place });
		dav.files.clear();
		dav.folders.clear();
		dav.folders.add("/dav/");
		expect(await service.deliver(again)).toEqual({ place });
		expect(paths()).toEqual([PATH]);
		// Somebody put another file there.
		dav.files.set(PATH, Buffer.from("something else"));
		expect(await service.deliver(again)).toEqual({
			place: "Board/2027/2027-01-05 Board v2.pdf",
		});
	});

	it("gives up when a hundred names are taken", async () => {
		const other: OutboundHttp = {
			fetch: async () => new Response("something else"),
		};
		await expect(
			serviceOf(other, access).deliver(delivery()),
		).rejects.toMatchObject({ refusal: { problem: "names-taken" } });
	});

	it("says why it does not take a file", async () => {
		const problem = async (work: Promise<unknown>) =>
			refusalOf(await work.catch((error: unknown) => error)).problem;
		const wrong = serviceOf(http, { ...access, secret: "wrong" });
		expect(await problem(wrong.deliver(delivery()))).toBe("status-401");
		const flat = delivery({ base: "Board" });
		dav.answers.push({ status: 404 }, { status: 507 });
		expect(await problem(service.deliver(flat))).toBe("status-507");
		expect(await problem(wrong.check())).toBe("status-401");
		for (const status of [200, 405]) {
			dav.answers.push({ status });
			expect(await problem(service.check())).toBe("not-webdav");
		}
		await expect(service.check()).resolves.toBeUndefined();
	});
});

describe("Paperless-ngx", async () => {
	const paperless = await startPaperless();
	afterAll(() => paperless.close());
	const access: Access = {
		kind: "paperless",
		address: paperless.url,
		login: "",
		secret: "secret",
	};
	const service = serviceOf(http, access);
	const { documents, names, options } = paperless;
	const base = "Board, 2027-01-05";

	/** Delivers until the document is there, as the attempts of a job do. */
	async function arrive(more: Partial<Delivery> = {}): Promise<string> {
		let task: string | null = null;
		for (;;) {
			const delivered = await service.deliver(
				delivery({ base, ...more, task }),
			);
			if ("place" in delivered) return delivered.place;
			({ task } = delivered);
		}
	}
	const problem = async (work: Promise<unknown>) =>
		refusalOf(await work.catch((error: unknown) => error)).problem;

	beforeEach(() => {
		documents.clear();
		paperless.trash.length = 0;
		paperless.requests.length = 0;
		for (const known of Object.values(names)) known.length = 0;
		Object.assign(options, {
			major: 3,
			refusesDuplicates: false,
			failure: undefined,
		});
	});

	it("gets a document with its title, date and tags", async () => {
		names["tags"]!.push("minutes");
		const place = await arrive({
			tags: ["Minutes", "2027"],
			correspondent: "Club",
			documentType: "Protocol",
		});
		expect(documents.get(Number(place))!.fields).toEqual({
			title: [base],
			created: ["2027-01-05"],
			// The tag that was there, and a new one.
			tags: ["1", "2"],
			correspondent: ["1"],
			document_type: ["1"],
			file: [`${base}.pdf`],
		});
		expect(names).toEqual({
			tags: ["minutes", "2027"],
			correspondents: ["Club"],
			document_types: ["Protocol"],
		});
	});

	it("gets the same file once, also when the answer was lost", async () => {
		for (const major of [3, 2] as const) {
			options.major = major;
			documents.clear();
			const place = await arrive();
			expect(await arrive()).toBe(place);
			expect(documents.size).toBe(1);
		}
	});

	it("gets a correction as a new version of the document", async () => {
		const place = await arrive();
		const next = { bytes: SECOND, current: place, earlier: 1 };
		expect(await arrive(next)).toBe(place);
		expect(
			documents.get(Number(place))!.versions.map(({ label }) => label),
		).toEqual([undefined, "v2"]);
		// The version is known, too.
		expect(await arrive(next)).toBe(place);
		expect(documents.get(Number(place))!.versions).toHaveLength(2);
	});

	it("gets a second document where there are no versions, or the first is gone", async () => {
		options.major = 2;
		const place = await arrive();
		const second = await arrive({
			bytes: SECOND,
			current: place,
			earlier: 1,
		});
		expect(second).not.toBe(place);
		expect([...documents.keys()].map(String)).toEqual([place, second]);
		options.major = 3;
		documents.clear();
		expect(await arrive({ current: second })).not.toBe(second);
		expect(documents.size).toBe(1);
	});

	it("puts the earlier document into the trash when files are replaced", async () => {
		const place = await arrive({ correction: "replace" });
		const next = {
			bytes: SECOND,
			correction: "replace" as const,
			current: place,
			earlier: 1,
		};
		const second = await arrive(next);
		expect([...documents.keys()].map(String)).toEqual([second]);
		expect(paperless.trash.map(String)).toEqual([place]);
		// Somebody was faster.
		expect(await arrive(next)).toBe(second);
		// The document itself stays.
		expect(await arrive({ ...next, current: second })).toBe(second);
		expect(documents.size).toBe(1);
	});

	it("counts a file as archived that it refuses because it has it", async () => {
		const place = await arrive();
		options.refusesDuplicates = true;
		const { task } = (await service.deliver(
			delivery({ base, bytes: SECOND }),
		)) as { task: string };
		documents.get(Number(place))!.versions[0]!.content = Buffer.from(SECOND);
		await service.deliver(delivery({ base, bytes: SECOND, task }));
		expect(
			await service.deliver(delivery({ base, bytes: SECOND, task })),
		).toEqual({ place });
	});

	it("starts again when a task is lost, and says when a file is refused", async () => {
		expect(await service.deliver(delivery({ base, task: "gone" }))).toEqual({
			task: expect.any(String),
		});
		options.failure = "File type not supported";
		expect(await problem(arrive())).toBe("rejected");
	});

	it("says why it does not take a file", async () => {
		const wrong = serviceOf(http, { ...access, secret: "wrong" });
		expect(await problem(wrong.check())).toBe("status-401");
		await expect(service.check()).resolves.toBeUndefined();
		const other: OutboundHttp = {
			fetch: async () => new Response("<html>A start page</html>"),
		};
		expect(await problem(serviceOf(other, access).check())).toBe(
			"not-paperless",
		);
		paperless.answers.push({ status: 200 }, { status: 200 }, { status: 404 });
		expect(await problem(service.deliver(delivery({ base })))).toBe(
			"not-paperless",
		);
		paperless.answers.length = 0;
		// The address of an older Paperless, or of something else.
		const noUploads: OutboundHttp = {
			fetch: (url, init) =>
				init?.method === "POST"
					? Promise.resolve(new Response(null, { status: 404 }))
					: http.fetch(url, init),
		};
		expect(
			await problem(serviceOf(noUploads, access).deliver(delivery({ base }))),
		).toBe("status-404");
		const place = await arrive();
		const noDelete: OutboundHttp = {
			fetch: (url, init) =>
				init?.method === "DELETE"
					? Promise.resolve(new Response(null, { status: 403 }))
					: http.fetch(url, init),
		};
		const second = await arrive({ bytes: SECOND });
		expect(
			await problem(
				serviceOf(noDelete, access).deliver(
					delivery({
						base,
						bytes: SECOND,
						correction: "replace",
						current: place,
					}),
				),
			),
		).toBe("status-403");
		expect(second).not.toBe(place);
	});
});
