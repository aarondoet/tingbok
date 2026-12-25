/**
 * An in-process BigBlueButton server for the tests of a plugin that opens rooms: the `create` and `join` calls
 * of its API, with the checksum every call carries (the call's name, its query string and the shared secret,
 * hashed). It keeps the rooms in memory and records the calls it answered.
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeBigBlueButtonOptions {
	/** The shared secret (`bbb-conf --secret` on a real server). */
	secret: string;
}

export interface RecordedBigBlueButtonCall {
	/** The API call: `create`, `join` or whatever else was asked for. */
	call: string;
	/** The parameters, without the checksum. */
	params: Record<string, string>;
	/** Whether the checksum was right. */
	authentic: boolean;
}

/** How the server answers: normally, with an API error, with a server error, or with something that is no XML. */
export type FakeBigBlueButtonMode = "ok" | "refuse" | "error" | "garbage";

export interface FakeBigBlueButton {
	/** The server's base URL, as an admin enters it (`http://127.0.0.1:<port>/bigbluebutton`). */
	url: string;
	/** The open rooms: the parameters of the call that created each, by meeting ID. */
	rooms: Map<string, Record<string, string>>;
	/** Every call answered, in order. */
	calls: RecordedBigBlueButtonCall[];
	/** How the next calls are answered. */
	mode: FakeBigBlueButtonMode;
	close(): Promise<void>;
}

const API_PATH = "/bigbluebutton/api/";

/** The hash functions a server accepts for the checksum, by the length of their hexadecimal output. */
const ALGORITHMS: Readonly<Record<number, string>> = {
	40: "sha1",
	64: "sha256",
	96: "sha384",
	128: "sha512",
};

function xml(code: "SUCCESS" | "FAILED", fields: Record<string, string>) {
	const body = Object.entries(fields)
		.map(([name, value]) => `<${name}>${value}</${name}>`)
		.join("");
	return `<response><returncode>${code}</returncode>${body}</response>`;
}

/** Starts the server on a random local port. */
export async function startFakeBigBlueButton(
	options: FakeBigBlueButtonOptions,
): Promise<FakeBigBlueButton> {
	const rooms = new Map<string, Record<string, string>>();
	const calls: RecordedBigBlueButtonCall[] = [];

	const answer = (
		call: string,
		params: Record<string, string>,
		authentic: boolean,
	): string => {
		if (!authentic || fake.mode === "refuse") {
			return xml("FAILED", {
				messageKey: "checksumError",
				message: "Checksums do not match",
			});
		}
		const { meetingID = "", name = "" } = params;
		if (call === "create") {
			if (meetingID.length < 2 || name.length < 2) {
				return xml("FAILED", { messageKey: "validationError" });
			}
			// A repeated call answers with the room that is already open.
			const repeated = rooms.has(meetingID);
			if (!repeated) rooms.set(meetingID, params);
			return xml("SUCCESS", {
				meetingID,
				messageKey: repeated ? "duplicateWarning" : "",
			});
		}
		if (call === "join") {
			return rooms.has(meetingID)
				? xml("SUCCESS", { messageKey: "successfullyJoined" })
				: xml("FAILED", { messageKey: "invalidMeetingIdentifier" });
		}
		return xml("FAILED", { messageKey: "unsupportedRequest" });
	};

	const server: Server = createServer((request, response) => {
		const [path, query = ""] = request.url!.split("?") as [string, string?];
		if (!path.startsWith(API_PATH)) {
			response.writeHead(404).end();
			return;
		}
		if (fake.mode === "error") {
			response.writeHead(500).end();
			return;
		}
		if (fake.mode === "garbage") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end("<!doctype html><title>Welcome</title>");
			return;
		}
		const call = path.slice(API_PATH.length);
		// The checksum covers the query string exactly as it was sent, without the checksum itself.
		const signed = query.replace(/&?checksum=[^&]*/, "");
		const params = Object.fromEntries(new URLSearchParams(query));
		const { checksum = "", ...rest } = params;
		const algorithm = ALGORITHMS[checksum.length];
		const authentic =
			algorithm !== undefined &&
			createHash(algorithm)
				.update(call + signed + options.secret)
				.digest("hex") === checksum;
		calls.push({ call, params: rest, authentic });
		response.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
		response.end(answer(call, rest, authentic));
	});
	// eslint-disable-next-line tingbok/no-bus-transport -- a test-only server on this machine, not the bus.
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	const fake: FakeBigBlueButton = {
		url: `http://127.0.0.1:${port}/bigbluebutton`,
		rooms,
		calls,
		mode: "ok",
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
	return fake;
}
