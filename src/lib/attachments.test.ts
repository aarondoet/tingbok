import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
	AttachmentLimits,
	attachmentPath,
	attachmentsUrl,
	imageSource,
	isAttachmentName,
	MAX_ATTACHMENT_NAME,
	nameFromFile,
} from "./attachments.ts";
import { SaveAttachmentLimits } from "./remote/attachments.schema.ts";

describe("attachment names", () => {
	it.each(["plan.png", "Meeting notes (2).pdf", "ü.txt"])(
		"accepts %s",
		(name) => {
			expect(isAttachmentName(name)).toBe(true);
		},
	);
	it.each([
		"",
		" a.png",
		"a.png ",
		"a/b.png",
		"a\\b.png",
		"c:x.png",
		"a..png",
		"a%20.png",
		"a\u0000.png",
		"x".repeat(MAX_ATTACHMENT_NAME + 1),
	])("refuses %j", (name) => {
		expect(isAttachmentName(name)).toBe(false);
	});
	it("cleans a browser's file name", () => {
		expect(nameFromFile("C:\\dir\\a:b%c.png")).toBe("a-b-c.png");
		expect(nameFromFile("x/../y..z.png")).toBe("y.z.png");
		expect(nameFromFile("\u0001 a.png ")).toBe("a.png");
		expect(nameFromFile("dir/")).toBe("");
		expect(nameFromFile("x".repeat(500))).toHaveLength(MAX_ATTACHMENT_NAME);
	});
});

describe("paths", () => {
	it("builds the attachment routes", () => {
		expect(attachmentsUrl("a b")).toBe("/protocols/a%20b/attachments");
		expect(attachmentPath("s", "my image.png")).toBe(
			"/protocols/s/attachments/my%20image.png",
		);
	});
	it("resolves an image source to its attachment or to nothing", () => {
		const base = "/protocols/s/attachments";
		expect(imageSource("image.jpg", base)).toBe(`${base}/image.jpg`);
		expect(imageSource("./my%20image.jpg", base)).toBe(
			`${base}/my%20image.jpg`,
		);
		expect(imageSource("100%.png", base)).toBe(`${base}/100%25.png`);
		expect(imageSource("https://x.org/a.png", base)).toBeUndefined();
		expect(imageSource("a/b.png", base)).toBeUndefined();
	});
});

describe("the limits", () => {
	it("checks the stored setting", () => {
		expect(
			v.safeParse(AttachmentLimits, {
				maxBytes: 1,
				mimeTypes: [" Image/PNG "],
			}).output,
		).toEqual({ maxBytes: 1, mimeTypes: ["image/png"] });
		expect(
			v.safeParse(AttachmentLimits, { maxBytes: 0, mimeTypes: ["a/b"] })
				.success,
		).toBe(false);
	});
	it("reads the form: mebibytes, separators and duplicates", () => {
		expect(
			v.parse(SaveAttachmentLimits, {
				maxMegabytes: " 2 ",
				mimeTypes: "a/b, C/D\n\na/b",
			}),
		).toEqual({ maxBytes: 2 * 1024 * 1024, mimeTypes: ["a/b", "c/d"] });
	});
});
