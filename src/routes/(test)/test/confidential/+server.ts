import { error, json } from "@sveltejs/kit";
import * as Y from "@y/y";
import { eq } from "drizzle-orm";
import {
	attachmentDeps,
	attachmentPolicy,
	uploadAttachment,
} from "#lib/server/attachments/index.ts";
import { bus } from "#lib/server/bus/index.ts";
import { recordAttribution } from "#lib/server/collab/attribution.ts";
import { createCollabStore } from "#lib/server/collab/store.ts";
import { db } from "#lib/server/db/index.ts";
import type { Transaction } from "#lib/server/db/client.ts";
import {
	meetingType,
	meetingTypeAccess,
	protocol,
	user,
} from "#lib/server/db/schema/index.ts";
import { jobs } from "#lib/server/jobs/index.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { enqueueCompile } from "#lib/server/indexer/compile.ts";
import { invalidateTypeAccess } from "#lib/server/permissions/index.ts";
import { performAction } from "#lib/server/protocols/status.ts";
import { publicPath } from "#lib/protocols/public-path.ts";
import { publishProtocol } from "#lib/server/protocols/publish.ts";
import { currentSource } from "#lib/server/protocol-access/document.ts";
import { instancePublishDeps } from "#lib/server/protocols/publish-instance.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const REQUEST = { ip: "192.0.2.20", userAgent: "confidentiality-matrix" };

/** The body of a seed: the document, the access levels of its type and its attachments. */
type SeedBody = {
	source: string;
	/** The group that gets the editorial and internal levels of the type. */
	editorial: string;
	/** The group that gets the internal level of the type. */
	internal: string;
	attachments: { name: string; access: "public" | "internal"; text: string }[];
};

/** A file with the PNG signature: the upload checks the signature, nothing more. */
function pngBody(text: string): AsyncIterable<Uint8Array> {
	// The signature is raw bytes: a string would encode its first byte as two.
	const signature = Uint8Array.of(
		0x89,
		0x50,
		0x4e,
		0x47,
		0x0d,
		0x0a,
		0x1a,
		0x0a,
	);
	const bytes = new Uint8Array([
		...signature,
		...new TextEncoder().encode(text),
	]);
	return (async function* () {
		yield bytes;
	})();
}

/** The ID the compile gave the first motion block of a text: the `id` of its front matter. */
function motionIdOf(source: string): string {
	const front = /```motion\n---\n([\s\S]*?)\n---\n/.exec(source)?.[1] ?? "";
	const id = /^id: (M-\d+)$/m.exec(front)?.[1];
	if (!id) throw new Error("The compile gave the motion block no ID.");
	return id;
}

/**
 * Test-only. `POST` with a `SeedBody` creates a meeting type that allows anonymous reading, gives the two groups
 * their levels, creates a protocol with the document as its source and uploads the attachments. Then it publishes
 * the protocol through the publish flow of the app. Answers the ids, the slug, the public path and the motion ID.
 */
async function seed(request: Request) {
	const body = (await request.json()) as SeedBody;
	const suffix = crypto.randomUUID().slice(0, 8);
	const slug = `cm${suffix}-2026-12-21`;
	const shortName = `cm${suffix}`;
	const store = createCollabStore({
		database: db(),
		bus: bus(),
		jobs: jobs(),
		recordAttribution,
	});
	const [created] = await db()
		.insert(meetingType)
		.values({ name: `Matrix ${suffix}`, shortName, anonymousRead: true })
		.returning({ id: meetingType.id });
	const typeId = created!.id;
	await db()
		.insert(meetingTypeAccess)
		.values([
			{ typeId, level: "editorial", groupName: body.editorial },
			{ typeId, level: "internal", groupName: body.internal },
		]);
	const [row] = await db()
		.insert(protocol)
		.values({ slug, typeId })
		.returning({ id: protocol.id });
	await db().transaction((tx) => invalidateTypeAccess(tx));
	const protocolId = row!.id;
	// The lifecycle of the header actions, as the protocol's page performs them: "Start meeting", then "Compile draft".
	const change = {
		hooks: hookEngine.core,
		actor: { kind: "system" as const },
		request: REQUEST,
		enqueueCompile: (tx: Transaction, id: string) =>
			enqueueCompile(jobs(), tx, id),
	};
	for (const action of ["start", "compile"] as const) {
		await db().transaction((tx) =>
			performAction(tx, protocolId, action, change),
		);
	}
	const doc = new Y.Doc();
	doc.get("source").insert(0, body.source);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc), {
		kind: "system",
	});
	for (const file of body.attachments) {
		await uploadAttachment(attachmentDeps(), {
			protocolId,
			typeId,
			name: file.name,
			access: file.access,
			declaredMime: "image/png",
			body: pngBody(file.text),
			policy: await attachmentPolicy(db()),
			renameIfTaken: false,
			actor: { kind: "system" },
			request: REQUEST,
		});
	}
	await publishProtocol(await instancePublishDeps("en"), protocolId, {
		actor: { kind: "system" },
		request: REQUEST,
	});
	// The publish compiles the text, and the compile gives the motion block its ID: the test needs that ID.
	const motion = motionIdOf(await currentSource(db(), protocolId));
	return json({
		typeId,
		protocolId,
		slug,
		publicPath: publicPath(shortName, slug),
		motion,
		marker: MARKER,
	});
}

/** Test-only. `?email=…` answers the id of the user with that email, for an API key. */
async function userId(url: URL) {
	const [found] = await db()
		.select({ id: user.id })
		.from(user)
		.where(eq(user.email, url.searchParams.get("email") ?? ""));
	return json({ id: found?.id ?? null, marker: MARKER });
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops the handlers and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? userId(url) : error(404);

export const POST: RequestHandler = ({ request }) =>
	__TEST_ROUTES__ ? seed(request) : error(404);
