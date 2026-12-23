/*
 * The data export across instances (ADR 0073): two requests at once start one export, and of two downloads at
 * once, one gets the file and the other is refused, whichever instance serves them. Afterwards the export is
 * used up on both.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { useTestDatabase } from "../helpers/postgres.ts";
import { readZip, zipText } from "../helpers/zip.ts";
import { type Instance, startInstances, until } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [first, second] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];
const both = [first, second];
const address = "198.51.100.7";

/** Requests an export with the page's form, as a browser without JavaScript. */
async function requestExport(instance: Instance, cookies: Jar) {
	const html = await (
		await send(instance, "/admin/export", { cookies, address })
	).text();
	const action = [...html.matchAll(/<form[^>]*action="([^"]*)"/g)]
		.map((match) => match[1]!.replaceAll("&amp;", "&"))
		.find((value) => value.includes("requestInstanceExport"));
	if (!action) throw new Error("the page has no form that requests an export");
	return send(instance, `/admin/export${action}`, {
		cookies,
		address,
		form: {},
	});
}

it("builds one export for two requests, and gives it to one of two downloads", async () => {
	mockUser(mock, "ada", {
		name: "Ada",
		email: "ada-export@example.org",
		groups: ["admin"],
	});
	const cookies = await signIn(mock, "ada", first, second);

	const answers = await Promise.all(
		both.map((instance) => requestExport(instance, cookies)),
	);
	expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
	const rows = () => database.sql`SELECT id, state FROM instance_export`;
	expect(await rows()).toHaveLength(1);

	await until(async () => (await rows())[0]!.state === "ready", 45_000);
	const path = `/admin/export/${(await rows())[0]!.id}/download`;
	const download = (instance: Instance) =>
		send(instance, path, { cookies, address, form: {} });
	const downloads = await Promise.all(both.map(download));
	expect(downloads.map((answer) => answer.status).sort()).toEqual([200, 409]);
	const served = downloads.find((answer) => answer.status === 200)!;
	const files = await readZip(new Uint8Array(await served.arrayBuffer()));
	expect(JSON.parse(zipText(files, "manifest.json"))).toMatchObject({
		format: "tingbok-instance",
	});

	await until(async () => (await rows())[0]!.state === "downloaded", 5_000);
	for (const instance of both) {
		expect((await download(instance)).status).toBe(409);
	}
	const audited = await database.sql`
		SELECT action FROM audit_log WHERE action LIKE 'core:instance-export.%' ORDER BY seq`;
	expect(audited.map((entry) => entry.action)).toEqual([
		"core:instance-export.requested",
		"core:instance-export.download-started",
		"core:instance-export.downloaded",
	]);
});
