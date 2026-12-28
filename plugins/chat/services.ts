/*
 * The two services: what an address of each looks like, and how a message is posted to it. Errors come out as codes,
 * because the text of an error can hold the address.
 */
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import type { Kind } from "./types.ts";

/** A channel with its address opened. */
export type Target = { kind: Kind; address: string; tag: string };

/** The address in its normal form, or `undefined` when nothing can be posted to it. */
export function addressOf(kind: Kind, text: string): string | undefined {
	if (!URL.canParse(text.trim())) return undefined;
	const url = new URL(text.trim());
	if (!["https:", "http:"].includes(url.protocol)) return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	url.hash = "";
	// The page of an Apprise API lies elsewhere than the address that takes messages.
	if (kind === "apprise" && !/\/notify\/[^/]+\/?$/.test(url.pathname)) {
		return undefined;
	}
	return url.href;
}

const bodyOf = ({ kind, tag }: Target, text: string) =>
	kind === "slack"
		? { text }
		: {
				body: text,
				type: "info",
				format: "text",
				...(tag === "" ? {} : { tag }),
			};

/** Older versions of the Apprise API answer 204 when nothing is stored under the key. */
const accepted = (kind: Kind, response: Response) =>
	response.ok && !(kind === "apprise" && response.status === 204);

/** Why a message was not taken over: a code, and how long the service asked to wait. */
export type Refusal = { problem: string; waitSeconds?: number };

/** What the host refuses to call (`ctx.http`); other errors carry no `problem`. */
const problemOf = (error: unknown): string => {
	const { problem } = error as { problem?: unknown };
	return typeof problem === "string" ? problem : "unreachable";
};

/** Posts a message; `undefined` once the service has taken it over. */
export async function post(
	http: OutboundHttp,
	target: Target,
	text: string,
): Promise<Refusal | undefined> {
	let response: Response;
	try {
		response = await http.fetch(target.address, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				"user-agent": "Tingbok",
			},
			body: JSON.stringify(bodyOf(target, text)),
		});
	} catch (error) {
		return { problem: problemOf(error) };
	}
	if (accepted(target.kind, response)) return undefined;
	const wait = Number(response.headers.get("retry-after") ?? "");
	return {
		problem: `status-${response.status}`,
		...(Number.isFinite(wait) && wait > 0 ? { waitSeconds: wait } : {}),
	};
}
