/*
 * Paperless-ngx. It takes a file and works on it for a while, so a delivery has two halves: the upload gives a task,
 * and a later attempt asks what became of it. A correction becomes a new version of the document (version 3 and later)
 * or, where the target replaces files, a new document, and the earlier one goes to the trash.
 */
import type { OutboundHttp, OutboundInit } from "@tingbok/plugin-sdk";
import { createHash } from "node:crypto";
import * as v from "valibot";
import { refusedBy, RefusedError } from "./refusal.ts";
import {
	type Access,
	type Delivery,
	type Service,
	UPLOAD_TIMEOUT_MS,
} from "./services.ts";

/** Known to version 2.17 and later, and still to version 3. */
const ACCEPT = "application/json; version=9";

const found = v.object({ results: v.array(v.object({ id: v.number() })) });
const created = v.object({ id: v.number() });
const documentAnswer = v.object({
	versions: v.optional(
		v.array(v.object({ id: v.number(), checksum: v.nullish(v.string()) })),
		[],
	),
});
const tasks = v.array(
	v.object({
		status: v.string(),
		result: v.nullish(v.string()),
		related_document: v.nullish(v.union([v.string(), v.number()])),
	}),
);

const digest = (name: string, bytes: Uint8Array): string =>
	createHash(name).update(bytes).digest("hex");
/** How Paperless names the content of a file: SHA-256 since version 3, MD5 before. */
const checksumsOf = (bytes: Uint8Array): string[] => [
	digest("sha256", bytes),
	digest("md5", bytes),
];

export function createPaperless(
	http: OutboundHttp,
	{ address, secret }: Pick<Access, "address" | "secret">,
): Service {
	const call = (path: string, init: OutboundInit = {}) =>
		http.fetch(new URL(`api/${path}`, address), {
			...init,
			headers: {
				accept: ACCEPT,
				authorization: `Token ${secret}`,
				"user-agent": "Tingbok",
				...init.headers,
			},
		});

	const read = async <S extends v.GenericSchema>(
		schema: S,
		response: Response,
	): Promise<v.InferOutput<S>> => {
		if (!response.ok) throw refusedBy(response);
		const parsed = v.safeParse(
			schema,
			await response.json().catch(() => undefined),
		);
		if (parsed.success) return parsed.output;
		throw new RefusedError({ problem: "not-paperless" });
	};

	const search = async (path: string, query: Record<string, string>) =>
		(
			await read(
				found,
				await call(`${path}/?${new URLSearchParams(query).toString()}`),
			)
		).results[0]?.id;

	/** The number of a tag, correspondent or document type, which is made when there is none of that name. */
	const idOf = async (path: string, name: string): Promise<number> =>
		(await search(path, { name__iexact: name })) ??
		(
			await read(
				created,
				await call(`${path}/`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name }),
				}),
			)
		).id;

	/** Sends a form with a file and answers with the task. `undefined` when the address does not exist. */
	const upload = async (
		path: string,
		{ bytes, base }: Delivery,
		fields: [string, string][],
	): Promise<string | undefined> => {
		const form = new FormData();
		for (const [name, value] of fields) form.append(name, value);
		form.append(
			"document",
			new Blob([bytes as BlobPart], { type: "application/pdf" }),
			`${base}.pdf`,
		);
		// The host sends bytes, so the form is written out here.
		const body = new Response(form);
		const response = await call(path, {
			method: "POST",
			headers: { "content-type": body.headers.get("content-type")! },
			body: new Uint8Array(await body.arrayBuffer()),
			timeoutMs: UPLOAD_TIMEOUT_MS,
		});
		if (response.status === 404) return undefined;
		return read(v.string(), response);
	};

	const uploadDocument = async (delivery: Delivery): Promise<string> => {
		const { base, date, tags, correspondent, documentType } = delivery;
		const fields: [string, string][] = [
			["title", base],
			["created", date],
		];
		for (const tag of tags) {
			fields.push(["tags", String(await idOf("tags", tag))]);
		}
		if (correspondent !== "") {
			fields.push([
				"correspondent",
				String(await idOf("correspondents", correspondent)),
			]);
		}
		if (documentType !== "") {
			fields.push([
				"document_type",
				String(await idOf("document_types", documentType)),
			]);
		}
		const task = await upload("documents/post_document/", delivery, fields);
		if (task === undefined) throw new RefusedError({ problem: "status-404" });
		return task;
	};

	/** The document that holds exactly this file, as its first version or a later one of the protocol's document. */
	const documentOf = async (
		bytes: Uint8Array,
		current: string | null,
	): Promise<string | undefined> => {
		const checksums = checksumsOf(bytes);
		if (current !== null) {
			const response = await call(`documents/${current}/`);
			if (response.status !== 404) {
				const { versions } = await read(documentAnswer, response);
				if (versions.some(({ checksum }) => checksums.includes(checksum!))) {
					return current;
				}
			}
		}
		for (const checksum of checksums) {
			const id = await search("documents", { checksum__iexact: checksum });
			if (id !== undefined) return String(id);
		}
		return undefined;
	};

	/** What became of a task: the document, nothing yet, or no trace of it. */
	const documentOfTask = async (
		task: string,
	): Promise<{ place: string } | { task: string } | "lost" | "refused"> => {
		const [state] = await read(
			tasks,
			await call(`tasks/?${new URLSearchParams({ task_id: task }).toString()}`),
		);
		if (state === undefined) return "lost";
		const { status, related_document: id, result } = state;
		if (status === "SUCCESS" && id != null) return { place: String(id) };
		// Some installations refuse a file they have. Then it is archived already.
		const same = /duplicate of .*#(\d+)/i.exec(result ?? "")?.[1];
		if (same !== undefined) return { place: same };
		if (["SUCCESS", "FAILURE", "REVOKED"].includes(status)) return "refused";
		return { task };
	};

	/** Puts the earlier document of a protocol into the trash. */
	const discard = async (id: string) => {
		const response = await call(`documents/${id}/`, { method: "DELETE" });
		if (!response.ok && response.status !== 404) throw refusedBy(response);
	};

	const settle = async (
		{ correction, current }: Delivery,
		place: string,
	): Promise<{ place: string }> => {
		if (current === null || current === place) return { place };
		if (correction === "replace") {
			await discard(current);
			return { place };
		}
		// The task names the new version. The document keeps its number.
		const response = await call(`documents/${current}/`);
		if (response.status === 404) return { place };
		const { versions } = await read(documentAnswer, response);
		return {
			place: versions.some(({ id }) => String(id) === place) ? current : place,
		};
	};

	const deliver = async (delivery: Delivery) => {
		const { bytes, correction, current, task, earlier } = delivery;
		if (task !== null) {
			const state = await documentOfTask(task);
			if (state === "refused") throw new RefusedError({ problem: "rejected" });
			if (state !== "lost") {
				return "place" in state ? settle(delivery, state.place) : state;
			}
		}
		const known = await documentOf(bytes, current);
		if (known !== undefined) return settle(delivery, known);
		const next =
			correction === "keep" && current !== null
				? await upload(`documents/${current}/update_version/`, delivery, [
						["version_label", `v${earlier + 1}`],
					])
				: undefined;
		// Before version 3 there are no versions, and somebody may have deleted the document.
		return { task: next ?? (await uploadDocument(delivery)) };
	};

	const check = async () => {
		await read(found, await call("documents/?page_size=1"));
	};

	return { deliver, check };
}
