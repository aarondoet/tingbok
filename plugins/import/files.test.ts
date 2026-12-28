import { expect, it } from "vitest";
import { writeZip } from "../../tests/helpers/zip-browser.ts";
import { openFiles, TooLarge } from "./files.ts";

const MB = 1024 * 1024;
const zipFile = async (...args: Parameters<typeof writeZip>) =>
	new File([await writeZip(...args)], "export.ZIP");
const inFolder = (path: string, content = "") => {
	const file = new File([content], path.slice(path.lastIndexOf("/") + 1));
	return Object.assign(file, { webkitRelativePath: path });
};
const paths = (files: readonly { path: string }[]) =>
	files.map(({ path }) => path);

it("lists the files of each ZIP by itself, and the others together", async () => {
	const { folders, damaged } = await openFiles([
		await zipFile({ "a/b.md": "One", "manifest.json": "{}" }),
		new File(["Two"], "two.md"),
		await zipFile({ "c.md": "Three" }, { zip64: true }),
		inFolder("minutes/2026/four.md", "Four"),
	]);
	expect(damaged).toEqual([]);
	expect(folders.map(paths)).toEqual([
		["a/b.md", "manifest.json"],
		["c.md"],
		["two.md", "minutes/2026/four.md"],
	]);
	const read = async (folder: number, file: number) =>
		(await folders[folder]![file]!.read(MB)).text();
	expect(await read(0, 0)).toBe("One");
	expect(await read(1, 0)).toBe("Three");
	expect(await read(2, 1)).toBe("Four");
});

it("leaves out folders, and what computers add by themselves", async () => {
	const { folders } = await openFiles([
		await zipFile({
			"a/": "",
			"__MACOSX/a/._b.md": "",
			".DS_Store": "",
			"a/b.md": "",
		}),
		inFolder("minutes/.obsidian/x.md"),
	]);
	expect(folders.map(paths)).toEqual([["a/b.md"], []]);
});

it("stops reading at the limit, whatever a ZIP says about its sizes", async () => {
	const zip = await writeZip({ "bomb.md": "0".repeat(5 * MB) });
	expect(zip.byteLength).toBeLessThan(MB / 10);
	// The size after decompression, in the directory at the end of the archive.
	const view = new DataView(zip.buffer);
	let at = zip.byteLength - 4;
	while (view.getUint32(at, true) !== 0x02014b50) at -= 1;
	view.setUint32(at + 24, 10, true);
	const { folders } = await openFiles([
		new File([zip], "bomb.zip"),
		new File(["12345"], "big.md"),
	]);
	await expect(folders[0]![0]!.read(MB)).rejects.toThrow();
	await expect(folders[1]![0]!.read(4)).rejects.toThrow(TooLarge);

	const honest = await openFiles([
		await zipFile({ "bomb.md": "0".repeat(5 * MB) }),
	]);
	await expect(honest.folders[0]![0]!.read(MB)).rejects.toThrow(TooLarge);
});

it("names what is no ZIP, is cut off, or leads out of the archive", async () => {
	const good = await writeZip({ "a.md": "One" });
	const evil = await writeZip({ "aa/evil.md": "One" });
	const text = new TextDecoder("latin1").decode(evil);
	const bytes = Uint8Array.from(
		text.replaceAll("aa/evil.md", "../evil.md"),
		(char) => char.charCodeAt(0),
	);
	const { folders, damaged } = await openFiles([
		new File(["no archive"], "text.zip"),
		new File([good.slice(0, 40)], "short.zip"),
		new File([bytes], "evil.zip"),
	]);
	expect(folders).toEqual([[]]);
	expect(damaged).toEqual(["text.zip", "short.zip", "evil.zip"]);

	const many = new File([await writeZip({ a: "", b: "", c: "" })], "many.zip");
	expect((await openFiles([many], 2)).damaged).toEqual(["many.zip"]);
	expect((await openFiles([many], 3)).damaged).toEqual([]);
});
