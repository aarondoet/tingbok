import type { AttachmentInfo, PluginId, Provided } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
	EXTRACT_LIMIT,
	extractorOf,
	extractText,
	plannedTexts,
} from "./extraction.ts";
import type { TextExtractor } from "./types.ts";

const provided = (
	id: string,
	mimeTypes: string[],
	extract: TextExtractor["extract"] = async () => id,
): Provided<TextExtractor> => ({
	key: `test:files/${id}`,
	pluginId: "test:files" as PluginId,
	provider: { id, mimeTypes, extract },
});
const file = (id: string, mime: string, size = 10): AttachmentInfo => ({
	id,
	name: `${id}.bin`,
	access: "public",
	mime,
	size,
});

describe("the extractor of a media type", () => {
	const extractors = [
		provided("any-image", ["image/*"]),
		provided("pdf", ["application/pdf"]),
		provided("png", ["image/png"]),
	];

	it("is the one that names the type, else the one for its kind", () => {
		expect(extractorOf(extractors, "image/png")?.provider.id).toBe("png");
		expect(extractorOf(extractors, "image/jpeg")?.provider.id).toBe(
			"any-image",
		);
		expect(
			extractorOf(extractors, "Application/PDF; version=1.7")?.provider.id,
		).toBe("pdf");
		expect(extractorOf(extractors, "text/plain")).toBeUndefined();
	});
});

describe("what a protocol's attachments contribute", () => {
	const row = (attachmentId: string, extractor: string, version: string) => ({
		attachmentId,
		protocolId: "p",
		extractor,
		version,
		text: `text of ${attachmentId}`,
		failed: false,
	});

	it("uses the stored texts and names the files that have to be read", () => {
		const { texts, missing } = plannedTexts(
			[
				file("known", "application/pdf"),
				file("old", "application/pdf"),
				file("other", "application/pdf"),
				file("new", "application/pdf"),
				file("large", "application/pdf", 101),
				file("unread", "text/plain"),
			],
			[
				row("known", "test:files/pdf", "2.0.0"),
				row("old", "test:files/pdf", "1.0.0"),
				row("other", "test:gone/pdf", "2.0.0"),
				row("unread", "test:gone/text", "2.0.0"),
			],
			{
				extractors: [provided("pdf", ["application/pdf"])],
				versionOf: () => "2.0.0",
				maxBytes: 100,
			},
		);
		expect([...texts]).toEqual([
			["known", "text of known"],
			// The text of the earlier version serves until the new one is there.
			["old", "text of old"],
		]);
		expect(missing).toEqual(["old", "other", "new"]);
	});
});

describe("reading a file", () => {
	const input = () => ({
		...file("a", "application/pdf"),
		protocolId: "p",
		body: new Blob(["bytes"]).stream() as ReadableStream<Uint8Array>,
	});
	const read = (extract: TextExtractor["extract"], timeoutMs = 5000) => {
		const warn = vi.fn();
		return extractText(provided("pdf", [], extract), input(), {
			timeoutMs,
			logger: { warn },
		}).then((text) => ({ text, warn }));
	};

	it("gives the extractor the file, and keeps its text without control characters", async () => {
		const { text, warn } = await read(
			async ({ body, protocolId, name }) =>
				` ${protocolId} ${name}\u0000\n\u0001${await new Response(body).text()}\ud800 `,
		);
		expect(text).toBe("p a.bin bytes\ufffd");
		expect(warn).not.toHaveBeenCalled();
	});

	it("cuts a long text", async () => {
		const { text } = await read(async () => "x".repeat(EXTRACT_LIMIT + 1));
		expect(text).toHaveLength(EXTRACT_LIMIT);
	});

	it("has no text when the extractor fails, answers with something else or takes too long", async () => {
		const failed = await read(() => {
			throw new Error("broken file");
		});
		expect(failed.text).toBeUndefined();
		expect(failed.warn).toHaveBeenCalledWith(
			expect.objectContaining({ extractor: "test:files/pdf", attachment: "a" }),
			"The text of an attachment could not be read",
		);
		expect(
			(await read(async () => undefined as unknown as string)).text,
		).toBeUndefined();

		let stopped = false;
		const late = await read(
			({ signal }) =>
				new Promise(() => {
					signal.addEventListener("abort", () => (stopped = true));
				}),
			20,
		);
		expect(late.text).toBeUndefined();
		expect(stopped).toBe(true);
	});
});
