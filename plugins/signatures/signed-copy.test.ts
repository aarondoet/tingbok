import { PDF } from "@libpdf/core";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { readPdf } from "../../tests/helpers/pdf.ts";
import { wrapped } from "./page.ts";
import { type SignedCopy, signedCopy } from "./signed-copy.ts";

useLocale("en");

async function published(language?: string): Promise<Uint8Array> {
	const pdf = PDF.create();
	if (language !== undefined) pdf.setLanguage(language);
	pdf.addPage({ size: "a4" }).drawText("The minutes", { x: 50, y: 700 });
	return pdf.save();
}
const HASH = "ab".repeat(32);
const copyOf = async (more: Partial<SignedCopy> = {}) =>
	signedCopy({
		published: await published(),
		hashes: [{ version: "public", hash: HASH }],
		typeName: "Board",
		date: "2027-03-15",
		timeZone: "Europe/Berlin",
		signatures: [
			{ role: "Chair", name: "Zoë Łukasz Ελένη Иван", at: "2027-03-20T12:05" },
		],
		...more,
	});

describe("the signed copy", () => {
	it("keeps the published bytes and names who signed, when and what", async () => {
		const original = await published("en");
		const copy = await copyOf({ published: original });
		expect(Buffer.from(copy.subarray(0, original.length))).toEqual(
			Buffer.from(original),
		);
		const { pages, text } = await readPdf(copy);
		expect(pages).toBe(2);
		for (const part of [
			"The minutes",
			"Board, March 15, 2027",
			"Zoë Łukasz Ελένη Иван",
			"Signed on March 20, 2027",
			"(Europe/Berlin)",
			HASH,
			`its first ${original.length} bytes`,
		]) {
			expect(text.replace(/\s+/g, " ")).toContain(part);
		}
	});

	it("speaks the language of the published file, or English when that names none", async () => {
		const german = await copyOf({ published: await published("de") });
		expect((await readPdf(german)).text).toContain("Unterschriften");
		expect((await readPdf(await copyOf())).text).toContain("Signatures");
	});

	it("goes on to another page when there are many signatures", async () => {
		const one = { role: "Member", name: null, at: "2027-03-20T12:05" };
		const { pages, text } = await readPdf(
			await copyOf({ signatures: Array.from({ length: 10 }, () => one) }),
		);
		expect(pages).toBe(3);
		expect(text.match(/Name removed/g)).toHaveLength(10);
	});

	it("marks what the font cannot write", async () => {
		const name = "王 Wang";
		const { text } = await readPdf(
			await copyOf({
				signatures: [{ role: "Chair", name, at: "2027-03-20T12:05" }],
			}),
		);
		expect(text).toContain("\u{fffd} Wang");
	});

	it("is refused when the published bytes would change", async () => {
		const original = await published();
		const save = vi
			.spyOn(PDF.prototype, "save")
			.mockImplementation(async () => new Uint8Array(original.length + 5));
		await expect(copyOf({ published: original })).rejects.toThrow(/changed/);
		save.mockRestore();
	});
});

describe("wrapped", () => {
	const lines = (text: string, width: number) =>
		wrapped(text, width, (part) => part.length);

	it("breaks between words, and cuts a word that is too long", () => {
		expect(lines("one two three", 7)).toEqual(["one two", "three"]);
		expect(lines("a abcdefgh b", 3)).toEqual(["a", "abc", "def", "gh", "b"]);
		expect(lines("abcd", 3)).toEqual(["abc", "d"]);
		expect(lines("", 5)).toEqual([""]);
	});
});
