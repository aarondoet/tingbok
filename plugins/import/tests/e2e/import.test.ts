import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAdmin } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import {
	type Published,
	SEED_BODY,
} from "../../../../tests/helpers/publish-seed.ts";
import { readZip, zipText } from "../../../../tests/helpers/zip.ts";
import { writeZip } from "../../../../tests/helpers/zip-browser.ts";

/*
 * An import as an administrator does it, with the real files of an export: they are made to look as if they came from
 * another instance, imported, and exported again. Apart from the numbers nothing may be different.
 */

test.beforeEach(async ({ page }) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:attendance,builtin:motions,builtin:todos,builtin:meetings,tingbok:import",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
});

const PNG = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);

interface Manifest {
	protocol: { id: string; type: { id: string; shortName: string } };
	attachments: object[];
	texts: { version: string; path: string }[];
}

/** The internal ZIP of a protocol: its manifest and its text. */
async function download(page: Page, slug: string) {
	const response = await page.request.get(
		`/protocols/${slug}/export.zip?version=internal`,
	);
	expect(response.status()).toBe(200);
	const files = await readZip(await response.body());
	return {
		files,
		manifest: JSON.parse(zipText(files, "manifest.json")) as Manifest,
		text: zipText(files, "protocol.internal.md"),
	};
}

/** The text without what an import changes: the numbers. */
const withoutNumbers = (text: string) => text.replaceAll(/\b[MTP]-\d+/g, "X-0");

test("a protocol of another instance arrives as it was, with new numbers, its people and its files", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	const response = await page.request.post("/test/confidential", {
		data: {
			...SEED_BODY,
			source: SEED_BODY.source.replace(
				"date: 2026-12-21\n",
				"date: 2026-12-21\nattendees:\n  - guest: Gerd Guest\n  - person: P-9001\n  - person: P-9002\n",
			),
		},
	});
	expect(response.status(), await response.text()).toBe(200);
	const { slug } = (await response.json()) as Published;
	await signInAdmin(page, "Ida Import");
	const original = await download(page, slug);
	const { manifest } = original;
	const [number] = /M-\d+/.exec(original.text)!;

	// The same protocol, as the export of another instance holds it.
	manifest.protocol.id = randomUUID();
	manifest.protocol.type.id = randomUUID();
	manifest.attachments = [
		{
			name: "plan.png",
			access: "internal",
			mime: "image/png",
			path: "attachments/plan.png",
		},
		{ name: "virus.exe", access: "public", mime: "a/b", path: "virus.exe" },
	];
	const zip = await writeZip({
		"manifest.json": JSON.stringify({
			format: "tingbok-instance",
			formatVersion: 1,
			datasets: [{ key: "builtin:people/people", path: "people.jsonl" }],
		}),
		"people.jsonl": JSON.stringify({
			id: "P-9001",
			data: { displayName: "Petra Past", handle: "petra-past" },
		}),
		"protocols/a/manifest.json": JSON.stringify(manifest),
		"protocols/a/protocol.internal.md": original.text,
		"protocols/a/attachments/plan.png": PNG,
		"protocols/a/virus.exe": "x",
	});
	const file = {
		name: "instance.zip",
		mimeType: "application/zip",
		buffer: Buffer.from(zip),
	};

	await gotoHydrated("/x/tingbok/import");
	await expectAccessible();
	await page.getByLabel("Files (.zip or .md)").setInputFiles(file);
	await expect(page.getByText("Found one protocol.")).toBeVisible();
	await expect(page.getByLabel("Petra Past, in one protocol")).toHaveValue(
		"guest",
	);
	await expect(page.getByLabel("P-9002, in one protocol")).toHaveValue("leave");
	await page.getByRole("radio", { name: "Draft" }).check();
	await expectAccessible();
	await page.getByRole("button", { name: "Import one protocol" }).click();
	await expect(page.getByText("1 of 1 imported.")).toBeVisible();
	await expect(
		page.getByText("Not in the attendance list: P-9002"),
	).toBeVisible();
	await expect(page.getByText(/virus\.exe was refused/)).toBeVisible();
	await expectAccessible();

	const link = page.getByRole("link", { name: slug });
	const path = (await link.getAttribute("href"))!;
	const imported = await download(page, path.replace("/protocols/", ""));
	expect(imported.manifest.protocol).toMatchObject({
		status: "draft",
		date: "2026-12-21",
	});
	expect(imported.manifest.attachments).toMatchObject([
		{ name: "plan.png", access: "internal", mime: "image/png" },
	]);
	expect(new Uint8Array(imported.files.get("attachments/plan.png")!)).toEqual(
		PNG,
	);
	expect(imported.text).toMatch(/M-\d+/);
	expect(imported.text).not.toContain(`${number}\n`);
	expect(withoutNumbers(imported.text)).toBe(
		withoutNumbers(original.text).replace(
			"  - person: X-0\n  - person: X-0\n",
			"  - person: X-0\n",
		),
	);

	// The same file again: there is nothing left to import.
	await page.getByRole("button", { name: "Import more" }).click();
	await page.getByLabel("Files (.zip or .md)").setInputFiles(file);
	await page.getByText("One protocol is here already").click();
	await expect(link).toHaveAttribute("href", path);
	await expect(page.getByRole("button", { name: /^Import/ })).toHaveCount(0);
});

test("only an administrator finds the page", async ({ page, loginAs }) => {
	await loginAs({
		name: "Emil Editor",
		email: `emil-${randomUUID().slice(0, 8)}@example.org`,
		groups: ["staff"],
	});
	await page.goto("/protocols");
	await expect(
		page.getByRole("link", { name: "Import protocols" }),
	).toHaveCount(0);
	const form = new FormData();
	form.set("key", `protocol:${randomUUID()}`);
	form.set("name", "a.png");
	form.set("access", "public");
	form.set("file", new File(["x"], "a.png"));
	const refused = await page.request.post(
		"/api/v1/plugins/tingbok/import/attachments",
		{ multipart: form },
	);
	expect(refused.status()).toBe(403);
});
