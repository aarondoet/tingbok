import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** What a service was asked: a text, or to hear a recording. */
export type Asked =
	| {
			kind: "write";
			key: string | undefined;
			model: string;
			/** The messages as one text. */
			prompt: string;
	  }
	| {
			kind: "hear";
			key: string | undefined;
			model: string;
			format: string;
			type: string;
			bytes: Uint8Array;
	  };

type Json = Record<string, unknown>;

/** An AI service on this machine with the interface of OpenAI: it notes what it is asked and answers as a test says. */
export async function startAiService() {
	const asked: Asked[] = [];
	const service = {
		asked,
		/** Answers to the next requests, instead of what was asked for. */
		answers: [] as { status: number; headers?: Json; body?: string }[],
		/** The text for a prompt. */
		write: (() => "A text.") as (prompt: string) => string,
		/** What is heard in a part, or a status that refuses it. */
		hear: (() => ({ text: "Good evening." })) as (
			part: Asked & { kind: "hear" },
		) => Json | number | Promise<Json>,
		url: "",
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
	const server = createServer((request, response) => {
		void (async () => {
			const chunks: Buffer[] = [];
			for await (const chunk of request) chunks.push(chunk as Buffer);
			const body = Buffer.concat(chunks);
			const key = request.headers.authorization?.replace("Bearer ", "");
			const send = (status: number, answer?: Json) =>
				response
					.writeHead(status, { "content-type": "application/json" })
					.end(answer === undefined ? "" : JSON.stringify(answer));

			let answer: Json | number;
			if (request.url === "/v1/chat/completions") {
				const { model, messages } = JSON.parse(body.toString()) as {
					model: string;
					messages: { content: string }[];
				};
				const prompt = messages.map(({ content }) => content).join("\n\n");
				asked.push({ kind: "write", key, model, prompt });
				answer = {
					choices: [{ message: { content: service.write(prompt) } }],
				};
			} else if (request.url === "/v1/audio/transcriptions") {
				const form = await new Response(body, {
					headers: { "content-type": request.headers["content-type"]! },
				}).formData();
				const file = form.get("file") as File;
				const part = {
					kind: "hear" as const,
					key,
					model: String(form.get("model")),
					format: String(form.get("response_format")),
					type: file.type,
					bytes: new Uint8Array(await file.arrayBuffer()),
				};
				asked.push(part);
				answer = await service.hear(part);
			} else answer = 404;

			const forced = service.answers.shift();
			if (forced !== undefined) {
				response
					.writeHead(forced.status, forced.headers as Record<string, string>)
					.end(forced.body ?? "");
			} else if (typeof answer === "number") send(answer);
			else send(200, answer);
		})();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	service.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`;
	return service;
}
