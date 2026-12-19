/**
 * A fake IPP printer for the printer plugin's tests, an in-process HTTP server. It decodes the IPP requests
 * the printer plugin sends (RFC 8010) with the testkit's copy of the codec (`ipp.ts`), and answers
 * Get-Printer-Attributes, Print-Job and Get-Job-Attributes.
 * It keeps every document it receives, with the attributes of its job, so a test can assert exactly
 * what the printer was asked to print. Runs in-process, so it needs no container.
 *
 * `setMode` changes how the printer answers the next requests: `ok` (the default), `reject` (an IPP
 * client error), `drop` (it reads the request and closes the connection without a response: the
 * ambiguous case, the job may or may not have printed), or `offline` (it answers HTTP 503).
 */
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
	decodeMessage,
	encodeRequest,
	ipp,
	type IppMessage,
	JOB_STATE,
	OPERATION,
	valueOf,
} from "./ipp.ts";

export type FakePrinterMode = "ok" | "reject" | "drop" | "offline";

/** One Print-Job the printer received. */
export type ReceivedJob = {
	/** The printer's job id. */
	id: number;
	name: string;
	user: string;
	format: string;
	/** The job attributes as sent, by name (the first value of each). */
	attributes: Record<string, unknown>;
	/** The document bytes. */
	document: Uint8Array;
};

export type FakePrinter = {
	/** The printer URI, e.g. `ipp://127.0.0.1:41631/ipp/print`. */
	uri: string;
	/** The Print-Job requests received so far, in order. */
	jobs(): ReceivedJob[];
	/** The number of requests received, of any kind. */
	requests(): number;
	/** The state the printer reports for a job (default: completed). */
	setJobState(id: number, state: number): void;
	setMode(mode: FakePrinterMode): void;
	stop(): Promise<void>;
};

/** The attribute values of a job group, first value of each name. */
function firstValues(
	message: IppMessage,
	group: number,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const candidate of message.groups) {
		if (candidate.group !== group) continue;
		for (const [name, attribute] of Object.entries(candidate.attributes)) {
			out[name] = attribute.values[0];
		}
	}
	return out;
}

function reply(bytes: Uint8Array, response: ServerResponse): void {
	response.writeHead(200, { "content-type": "application/ipp" });
	response.end(bytes);
}

/** Starts the fake printer on a free local port. */
export async function startFakePrinter(): Promise<FakePrinter> {
	let mode: FakePrinterMode = "ok";
	let nextJobId = 1;
	let requestCount = 0;
	const jobs: ReceivedJob[] = [];
	const states = new Map<number, number>();

	const answer = (message: IppMessage, body: Uint8Array): Uint8Array => {
		const requestId = message.requestId;
		if (message.code === OPERATION.getPrinterAttributes) {
			return encodeRequest(0, requestId, [
				{
					group: "printer",
					attributes: {
						"printer-state": ipp.enumeration(3),
						"printer-state-reasons": ipp.keyword("none"),
						"document-format-supported": [
							ipp.mime("application/pdf"),
							ipp.mime("application/octet-stream"),
						],
						"sides-supported": [
							ipp.keyword("one-sided"),
							ipp.keyword("two-sided-long-edge"),
							ipp.keyword("two-sided-short-edge"),
						],
						"print-color-mode-supported": [
							ipp.keyword("color"),
							ipp.keyword("monochrome"),
						],
						"media-supported": [ipp.keyword("iso_a4_210x297mm")],
					},
				},
			]);
		}
		if (message.code === OPERATION.printJob) {
			const id = nextJobId;
			nextJobId += 1;
			const operation = firstValues(message, 0x01);
			const attributes = firstValues(message, 0x02);
			states.set(id, JOB_STATE.processing);
			jobs.push({
				id,
				name: String(operation["job-name"] ?? ""),
				user: String(operation["requesting-user-name"] ?? ""),
				format: String(operation["document-format"] ?? ""),
				attributes: { ...attributes },
				document: body,
			});
			return encodeRequest(0, requestId, [
				{
					group: "job",
					attributes: {
						"job-id": ipp.integer(id),
						"job-state": ipp.enumeration(JOB_STATE.processing),
					},
				},
			]);
		}
		if (message.code === OPERATION.getJobAttributes) {
			const id = Number(valueOf(message, 0x01, "job-id"));
			const state = states.get(id) ?? JOB_STATE.completed;
			return encodeRequest(0, requestId, [
				{ group: "job", attributes: { "job-state": ipp.enumeration(state) } },
			]);
		}
		return encodeRequest(0x0400, requestId, []);
	};

	const server: Server = createServer(
		(request: IncomingMessage, response: ServerResponse) => {
			const chunks: Buffer[] = [];
			request.on("data", (chunk: Buffer) => chunks.push(chunk));
			request.on("end", () => {
				requestCount += 1;
				if (mode === "offline") {
					response.writeHead(503);
					response.end();
					return;
				}
				const body = new Uint8Array(Buffer.concat(chunks));
				const message = decodeMessage(body);
				if (mode === "drop") {
					// The request is read; the connection ends without an answer.
					request.socket.destroy();
					return;
				}
				if (mode === "reject") {
					reply(encodeRequest(0x0400, message.requestId, []), response);
					return;
				}
				reply(answer(message, message.data), response);
			});
		},
	);
	// eslint-disable-next-line tingbok/no-bus-transport -- a test-only server on this machine, not the bus.
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;

	return {
		uri: `ipp://127.0.0.1:${port}/ipp/print`,
		jobs: () => [...jobs],
		requests: () => requestCount,
		setJobState(id, state) {
			states.set(id, state);
		},
		setMode(next) {
			mode = next;
		},
		async stop() {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
