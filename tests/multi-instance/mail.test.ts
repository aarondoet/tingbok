import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { startMailCatcher } from "../helpers/mailpit.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:mail` on two instances: every key is queued once however its calls spread over the
 * instances, and each queued mail is sent once, although the send job of every mail is run by the
 * workers of both instances. The SMTP settings are written on one instance and used by the other.
 */
const database = await useTestDatabase();
const catcher = await startMailCatcher();
afterAll(() => catcher.stop());
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

type Sent = { deliveryId: string; state: string; duplicate: boolean };

async function call(
	url: string,
	query: Record<string, string>,
): Promise<unknown> {
	const response = await fetch(
		`${url}/test/mail?${new URLSearchParams(query)}`,
	);
	expect(response.status).toBe(200);
	return response.json();
}

describe("mail on two instances", () => {
	it("queues and sends each mail once, however its calls and jobs spread over the instances", async () => {
		await call(a!.url, {
			op: "configure",
			host: catcher.smtp.host,
			port: String(catcher.smtp.port),
		});
		const run = randomUUID().slice(0, 8);
		const keys = Array.from({ length: 8 }, (_, index) => `mi-${run}-${index}`);
		// Both instances take every key at once, so each key is offered to the queue twice in parallel.
		const calls = keys.flatMap((key) =>
			[a!, b!].map(
				(instance) =>
					call(instance.url, {
						op: "send",
						key,
						to: `${key}@example.org`,
						subject: `Subject ${key}`,
					}) as Promise<Sent>,
			),
		);
		const sent = (await Promise.all(calls)) as Sent[];
		for (let index = 0; index < keys.length; index++) {
			const answers = sent.slice(index * 2, index * 2 + 2);
			expect(answers.filter((answer) => !answer.duplicate)).toHaveLength(1);
		}

		await until(async () => (await catcher.mails()).length >= keys.length);
		// Give a second delivery of any job the chance to show up.
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		const mails = await catcher.mails();
		expect(mails.map((mail) => mail.subject).toSorted()).toEqual(
			keys.map((key) => `Subject ${key}`).toSorted(),
		);

		const rows = await database.sql`
			SELECT state, attempts FROM plugin_builtin_mail.mail_delivery
			WHERE idempotency_key LIKE ${`send:mi-${run}-%`}`;
		expect(rows.map((row) => [row.state, row.attempts])).toEqual(
			keys.map(() => ["sent", 1]),
		);
	});
});

it("reports each sent mail to its observers once across both instances", async () => {
	await call(a!.url, { op: "observe" });
	await call(b!.url, { op: "observe" });
	const run = randomUUID().slice(0, 8);
	const keys = Array.from({ length: 4 }, (_, index) => `obs-${run}-${index}`);
	const sent = (await Promise.all(
		keys.map((key, index) =>
			call(index % 2 === 0 ? a!.url : b!.url, {
				op: "send",
				key,
				to: `${key}@example.org`,
				subject: `Observed ${key}`,
			}),
		),
	)) as Sent[];
	const ours = sent.map((answer) => answer.deliveryId);

	const observedOurs = async () =>
		[
			...((await call(a!.url, { op: "observed" })) as { sent: string[] }).sent,
			...((await call(b!.url, { op: "observed" })) as { sent: string[] }).sent,
		].filter((id) => ours.includes(id));
	// A plugin's events reach the core outbox when the relay runs (once a minute), and the sends happen
	// later, in the queue's jobs: so relay on both instances until the observers have seen every send.
	await until(async () => {
		for (const instance of [a!, b!]) {
			const relayed = await fetch(`${instance.url}/test/plugin-db?op=relay`);
			expect(relayed.status).toBe(200);
		}
		return (await observedOurs()).length >= keys.length;
	});
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 1500));
	expect((await observedOurs()).toSorted()).toEqual(ours.toSorted());
});

it("queues a rule invitation once across instances, and sends it once", async () => {
	await call(a!.url, {
		op: "configure",
		host: catcher.smtp.host,
		port: String(catcher.smtp.port),
	});
	const suffix = randomUUID().slice(0, 8);
	const typeId = randomUUID();
	const protocolId = randomUUID();
	await database.sql`
		INSERT INTO meeting_type (id, name, short_name, rules)
		VALUES (${typeId}, ${`Invite ${suffix}`}, ${`I${suffix}`}, ${database.sql.json([])})`;
	await database.sql`
		INSERT INTO protocol (id, slug, type_id, status, starts_at_local, date_only)
		VALUES (${protocolId}, ${`i${suffix}-2027-01-05`}, ${typeId}, 'planned',
			'2027-01-05 18:00:00', false)`;

	// Both instances fire the same rule run at once: the outbox may deliver the event to either of them.
	const run = randomUUID();
	const to = `invite-${suffix}@example.org`;
	const query = { op: "rule", run, protocol: protocolId, type: typeId, to };
	await Promise.all([call(a!.url, query), call(b!.url, query)]);

	const subject = `Invitation ${run}`;
	await until(async () => {
		// The outbox is relayed by hand here, as the relay runs once a minute.
		for (const instance of [a!, b!]) {
			const relayed = await fetch(`${instance.url}/test/plugin-db?op=relay`);
			expect(relayed.status).toBe(200);
		}
		return (await catcher.mails()).some((mail) => mail.subject === subject);
	});
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	const mails = (await catcher.mails()).filter(
		(mail) => mail.subject === subject,
	);
	expect(mails).toHaveLength(1);

	const rows = await database.sql`
		SELECT state, attempts FROM plugin_builtin_mail.mail_delivery
		WHERE idempotency_key = ${`rule:${run}:invitation:${to}`}`;
	expect(rows.map((row) => [row.state, row.attempts])).toEqual([["sent", 1]]);
});
