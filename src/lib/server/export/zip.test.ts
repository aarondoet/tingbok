import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it } from "vitest";
import { readZip } from "../../../../tests/helpers/zip.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createZip, ZipClosedError } from "./zip.ts";

const AT = Temporal.Instant.from("2026-12-23T10:00:00Z");

describe("createZip", () => {
	it("writes texts and streams in order, compressed or stored", async () => {
		const zip = createZip(AT);
		const bytes = buffer(zip.output);
		const long = "budget ".repeat(1000);
		await zip.add("a.md", long, { compress: true });
		await zip.add("files/ä.bin", Readable.from([Buffer.from("raw")]), {
			compress: false,
		});
		await zip.add("empty.jsonl", Readable.from([]), { compress: true });
		zip.end();
		const files = await readZip(await bytes);
		expect([...files.keys()]).toEqual(["a.md", "files/ä.bin", "empty.jsonl"]);
		expect(files.get("a.md")!.toString()).toBe(long);
		expect(files.get("files/ä.bin")!.toString()).toBe("raw");
		expect(files.get("empty.jsonl")!).toHaveLength(0);
		expect((await bytes).byteLength).toBeLessThan(long.length);
	});

	it("fails the pending entry and its source when the reader goes away", async () => {
		const zip = createZip(AT);
		// Never read: the source fills the buffers and waits.
		const endless = Readable.from(
			(async function* () {
				for (;;) yield Buffer.alloc(64 * 1024);
			})(),
		);
		const added = zip.add("big.bin", endless, { compress: false });
		zip.output.destroy();
		await expect(added).rejects.toBeInstanceOf(ZipClosedError);
		expect(endless.destroyed).toBe(true);
		const late = Readable.from(["x"]);
		await expect(
			zip.add("late.txt", late, { compress: true }),
		).rejects.toBeInstanceOf(ZipClosedError);
		expect(late.destroyed).toBe(true);
	});

	it("breaks the archive off when a source fails, or when it is given up", async () => {
		const zip = createZip(AT);
		const read = buffer(zip.output);
		read.catch(() => undefined);
		const broken = new Readable({
			read() {
				this.destroy(new Error("disk gone"));
			},
		});
		await expect(zip.add("x.bin", broken, { compress: false })).rejects.toThrow(
			"disk gone",
		);
		await expect(read).rejects.toThrow("disk gone");

		const other = createZip(AT);
		const given = buffer(other.output);
		other.fail(new Error("given up"));
		await expect(given).rejects.toThrow("given up");
	});
});
