/*
 * A service with the interface of OpenAI: `chat/completions` writes texts and `audio/transcriptions` hears recordings.
 * Many others speak it too, among them Ollama, vLLM, LocalAI and servers for Whisper on a machine of one's own.
 */
import type { OutboundHttp, OutboundInit } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { refusedBy, RefusedError } from "./refusal.ts";
import type { Heard } from "./transcript.ts";
import type { PartType } from "./types.ts";

/** How to reach a service, with its key opened. */
export type Access = {
	/** Ends with a slash. */
	address: string;
	/** Empty for a service that asks for none. */
	secret: string;
	/** Empty when it does not write texts. */
	textModel: string;
	/** Empty when it does not take recordings. */
	speechModel: string;
};

export type Message = { role: "system" | "user"; content: string };

export interface Service {
	write(messages: readonly Message[]): Promise<string>;
	/** What was said in a part, with times where the service knows them. */
	hear(part: { bytes: Uint8Array; type: PartType }): Promise<Heard>;
	/** Asks each model for something small. Throws when one does not answer. */
	check(): Promise<void>;
}

/** A model on a small machine takes its time. An attempt stays within the quarter of an hour that a job has. */
export const WRITE_TIMEOUT_MS = 12 * 60_000;
export const HEAR_TIMEOUT_MS = 12 * 60_000;
const CHECK_TIMEOUT_MS = 60_000;

const written = v.object({
	choices: v.pipe(
		v.array(v.object({ message: v.object({ content: v.string() }) })),
		v.minLength(1),
	),
});
const heard = v.object({
	text: v.string(),
	segments: v.optional(
		v.array(v.object({ start: v.number(), text: v.string() })),
	),
});

const FILE_NAMES: Record<PartType, string> = {
	"audio/ogg": "part.ogg",
	"audio/wav": "part.wav",
};

/** A second of silence. */
function silence(): Uint8Array {
	const rate = 16_000;
	const bytes = new Uint8Array(44 + rate * 2);
	const view = new DataView(bytes.buffer);
	const name = (at: number, text: string) =>
		bytes.set(new TextEncoder().encode(text), at);
	name(0, "RIFF");
	view.setUint32(4, bytes.length - 8, true);
	name(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	name(36, "data");
	view.setUint32(40, rate * 2, true);
	return bytes;
}

export function createService(
	http: OutboundHttp,
	{ address, secret, textModel, speechModel }: Access,
): Service {
	const call = (path: string, init: OutboundInit) =>
		http.fetch(new URL(path, address), {
			method: "POST",
			...init,
			headers: {
				accept: "application/json",
				"user-agent": "Tingbok",
				...(secret === "" ? {} : { authorization: `Bearer ${secret}` }),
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
		throw new RefusedError({ problem: "not-understood" });
	};

	const write = async (
		messages: readonly Message[],
		timeoutMs = WRITE_TIMEOUT_MS,
	): Promise<string> => {
		const response = await call("chat/completions", {
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ model: textModel, messages, stream: false }),
			timeoutMs,
		});
		return (await read(written, response)).choices[0]!.message.content;
	};

	const hear = async (
		{ bytes, type }: { bytes: Uint8Array; type: PartType },
		timeoutMs = HEAR_TIMEOUT_MS,
	): Promise<Heard> => {
		const ask = async (format: string) => {
			const form = new FormData();
			form.append("model", speechModel);
			form.append("response_format", format);
			form.append(
				"file",
				new Blob([bytes as BlobPart], { type }),
				FILE_NAMES[type],
			);
			// The host sends bytes, so the form is written out here.
			const body = new Response(form);
			return call("audio/transcriptions", {
				headers: { "content-type": body.headers.get("content-type")! },
				body: await body.arrayBuffer(),
				timeoutMs,
			});
		};
		// With times first. Models that know none refuse the format at once.
		const response = await ask("verbose_json");
		return read(heard, response.status === 400 ? await ask("json") : response);
	};

	return {
		write: (messages) => write(messages),
		hear: (part) => hear(part),
		check: async () => {
			if (textModel !== "") {
				await write(
					[{ role: "user", content: "Answer with OK." }],
					CHECK_TIMEOUT_MS,
				);
			}
			if (speechModel !== "") {
				await hear({ bytes: silence(), type: "audio/wav" }, CHECK_TIMEOUT_MS);
			}
		},
	};
}

/** An address in its normal form, with a slash at the end, or `undefined` when nothing can be sent to it. */
export function addressOf(text: string): string | undefined {
	if (!URL.canParse(text)) return undefined;
	const url = new URL(text);
	if (!["https:", "http:"].includes(url.protocol)) return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	url.hash = "";
	url.search = "";
	if (!url.pathname.endsWith("/")) url.pathname += "/";
	return url.href;
}
