import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { parse, stringify } from "devalue";
import { afterAll, expect, it } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { readZip, zipText } from "../../../../tests/helpers/zip.ts";
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import {
	mockUser,
	PUBLIC_URL,
	signIn,
} from "../../../../tests/multi-instance/session.ts";

/*
 * The steps of an import reach either instance, and an impatient browser sends some of them twice at the same moment.
 * There is still one protocol for each in the files, one number for each item, and one attachment.
 */
const PLUGINS = "builtin:people,builtin:motions,tingbok:import";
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
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** The address of the remote function `callPluginAction`, as the built client names it. */
function actionPath(): string {
	const folder = "build/client/_app/immutable/chunks";
	for (const name of readdirSync(folder)) {
		if (!name.endsWith(".js")) continue;
		const id = /[a-z0-9]+\/callPluginAction/.exec(
			readFileSync(join(folder, name), "utf8"),
		);
		if (id) return `/_app/remote/${id[0]}`;
	}
	throw new Error("The build has no callPluginAction");
}

it("imports each protocol once, whichever instance does a step", async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:import");
	});
	mockUser(mock, "ida", {
		name: "Ida Import",
		email: "ida@example.org",
		groups: ["admin"],
	});
	const cookies = await signIn(mock, "ida", a, b, "198.51.100.60");
	const headers = {
		origin: PUBLIC_URL,
		cookie: cookies.header(),
		"x-forwarded-for": "198.51.100.60",
	};
	const act = async <T>(
		instance: Instance,
		name: string,
		input: object,
	): Promise<T> => {
		const response = await fetch(`${instance.url}${actionPath()}`, {
			method: "POST",
			headers: { ...headers, "content-type": "application/json" },
			body: JSON.stringify({
				payload: Buffer.from(
					stringify({ plugin: "tingbok:import", name, input }),
				).toString("base64url"),
				refreshes: [],
			}),
		});
		const text = await response.text();
		expect(response.status, text).toBe(200);
		const answer = JSON.parse(text) as { type: string; data: string };
		expect(answer.type, text).toBe("result");
		return (parse(answer.data) as { _: T })._;
	};
	/** Does a step on both instances at once. */
	const both = <T>(name: string, input: object) =>
		Promise.all([a, b].map((instance) => act<T>(instance, name, input)));

	// raw-sql: a meeting type to import into.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'bi') RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType([a, b], typeId);

	const sources = [1, 2].map((n) => ({
		key: `protocol:${randomUUID()}`,
		date: `2026-01-0${n}`,
		text: `## Item\n\n\`\`\`motion\n---\nid: M-${n}\n---\nMotion ${n}.\n\`\`\`\n\nSee [[M-${3 - n}]].\n`,
	}));
	const { batchId } = await act<{ batchId: string }>(a, "begin", {
		keys: sources.map(({ key }) => key),
		people: [],
	});
	const slugs: string[] = [];
	for (const source of sources) {
		const paths = await both<{ path: string }>("create", {
			batchId,
			typeId,
			...source,
		});
		expect(paths[0]).toEqual(paths[1]);
		slugs.push(paths[0]!.path.replace("/protocols/", ""));
	}
	const upload = ({ url }: Instance) => {
		const form = new FormData();
		form.set("key", sources[0]!.key);
		form.set("name", "plan.pdf");
		form.set("access", "internal");
		form.set(
			"file",
			new File(["%PDF"], "plan.pdf", { type: "application/pdf" }),
		);
		return fetch(`${url}/api/v1/plugins/tingbok/import/attachments`, {
			method: "POST",
			headers,
			body: form,
		});
	};
	for (const { key, text } of sources) await both("write", { key, text });
	const uploads = await Promise.all([upload(a), upload(b)]);
	expect(uploads.map(({ status }) => status)).toEqual([200, 200]);
	expect(
		(
			await Promise.all(
				uploads.map(
					(response) => response.json() as Promise<{ added: boolean }>,
				),
			)
		)
			.map(({ added }) => added)
			.toSorted(),
	).toEqual([false, true]);

	const texts = await Promise.all(
		slugs.map(async (slug, index) => {
			const response = await fetch(
				`${[a, b][index]!.url}/protocols/${slug}/export.zip?version=internal`,
				{ headers },
			);
			expect(response.status).toBe(200);
			const files = await readZip(new Uint8Array(await response.arrayBuffer()));
			return zipText(files, "protocol.internal.md");
		}),
	);
	const numbers = texts.map((text) => /id: (M-\d+)/.exec(text)?.[1]);
	expect(new Set(numbers).size).toBe(2);
	expect(texts[0]).toContain(`See [[${numbers[1]}]].`);
	expect(texts[1]).toContain(`See [[${numbers[0]}]].`);

	for (const { key } of sources) {
		await act(b, "finish", { key, to: "in-progress" });
	}
	// raw-sql: what is left in the end.
	const protocols = await database.sql`
		SELECT status FROM protocol WHERE type_id = ${typeId}`;
	expect(protocols.map(({ status }) => status)).toEqual([
		"in-progress",
		"in-progress",
	]);
	const files = await database.sql`
		SELECT a.name FROM protocol_attachment a JOIN protocol p ON p.id = a.protocol_id
		WHERE p.type_id = ${typeId}`;
	expect(files).toHaveLength(1);
}, 120_000);
