import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * Plugin settings across instances (ADR 0037): a change made on one instance is read on
 * the other at once, through the bus's cache invalidation, long before the cache's time to live.
 * The secrets never reach a browser from either instance.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

type View = { values: Record<string, unknown>; secrets: string[] };

async function call<T>(url: string, query: string): Promise<T> {
	const response = await fetch(`${url}/test/settings?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

async function write(url: string, patch: unknown, scope = "global", id = "") {
	await call(
		url,
		`op=set&scope=${scope}&id=${id}&patch=${encodeURIComponent(JSON.stringify(patch))}`,
	);
}

it("shows a change made on one instance on the other at once, and never sends a secret", async () => {
	await write(a!.url, { label: "first", token: "secret-one" });
	// Instance B reads the values now, which fills its cache.
	const before = await call<View>(b!.url, "op=view&scope=global");
	expect(before.values).toEqual({ label: "first" });
	expect(before.secrets).toEqual(["token"]);

	await write(a!.url, { label: "second" });
	// No waiting for the time to live: the bus drops B's cached entry as soon as A commits. The poll
	// only allows for delivery, and it stops well before the 30-second time to live.
	const deadline = performance.now() + 2_000;
	let view = await call<View>(b!.url, "op=view&scope=global");
	while (view.values.label !== "second") {
		if (performance.now() > deadline)
			throw new Error("B still shows the old value");
		await new Promise((resolve) => setTimeout(resolve, 50));
		view = await call<View>(b!.url, "op=view&scope=global");
	}
	expect(view.values).toEqual({ label: "second" });

	const [onA, onB] = await Promise.all([
		fetch(`${a!.url}/test/settings?op=view&scope=global`).then((r) => r.text()),
		fetch(`${b!.url}/test/settings?op=view&scope=global`).then((r) => r.text()),
	]);
	expect(onA).not.toContain("secret-one");
	expect(onB).not.toContain("secret-one");
	const decrypted = await call<{ values: Record<string, unknown> }>(
		b!.url,
		"op=get&scope=global",
	);
	expect(decrypted.values).toEqual({ label: "second", token: "secret-one" });
});

it("shows a meeting type's change on the other instance at once", async () => {
	const { id } = await call<{ id: string }>(a!.url, "op=type");
	await write(b!.url, { label: "type-b", token: "type-secret" }, "type", id);
	expect(await call<View>(a!.url, `op=view&scope=type&id=${id}`)).toMatchObject(
		{
			values: { label: "type-b" },
			secrets: ["token"],
		},
	);
	// B reads the type now, which fills its cache, before A changes it.
	expect(
		(await call<View>(b!.url, `op=view&scope=type&id=${id}`)).values,
	).toEqual({ label: "type-b" });
	await write(a!.url, { label: "type-a" }, "type", id);
	const deadline = performance.now() + 2_000;
	let view = await call<View>(b!.url, `op=view&scope=type&id=${id}`);
	while (view.values.label !== "type-a") {
		if (performance.now() > deadline)
			throw new Error("B still shows the old value");
		await new Promise((resolve) => setTimeout(resolve, 50));
		view = await call<View>(b!.url, `op=view&scope=type&id=${id}`);
	}
	expect(view.secrets).toEqual(["token"]);
});

it("runs settings.changed once across both instances, with the changed names and no values", async () => {
	await call(a!.url, "op=observe");
	await call(b!.url, "op=observe");
	const { id } = await call<{ id: string }>(a!.url, "op=type");
	await write(
		b!.url,
		{ label: "observed", token: "observed-secret" },
		"type",
		id,
	);

	type Change = {
		pluginId: string;
		scope: string;
		scopeId?: string;
		changed: string[];
	};
	const changesOf = async (): Promise<Change[]> => [
		...(await call<{ changes: Change[] }>(a!.url, "op=observed")).changes,
		...(await call<{ changes: Change[] }>(b!.url, "op=observed")).changes,
	];
	const forThisType = async () =>
		(await changesOf()).filter((change) => change.scopeId === id);
	await until(async () => (await forThisType()).length >= 1);
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 1500));

	const changes = await forThisType();
	expect(changes).toHaveLength(1);
	expect(changes[0]).toMatchObject({
		pluginId: "fixture:settings",
		scope: "meetingType",
	});
	expect(changes[0]!.changed.toSorted()).toEqual(["label", "token"]);
	expect(JSON.stringify(changes)).not.toContain("observed-secret");
});
