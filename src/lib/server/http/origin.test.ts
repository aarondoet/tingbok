import { describe, expect, it, vi } from "vitest";
// The framework's own rule, which this app's check replaces: an upgrade that changes it shows here.
// @ts-expect-error SvelteKit ships no types for its internals.
import { is_csrf_forbidden } from "../../../../node_modules/@sveltejs/kit/src/runtime/server/csrf.js";
import { mayBeForged, originCheck } from "./origin.ts";

const OWN = "https://tingbok.example.org";
const FOREIGN = "https://elsewhere.example";

function request(
	method: string,
	headers: Record<string, string | undefined> = {},
): Request {
	const given = Object.entries(headers).filter(
		(entry): entry is [string, string] => entry[1] !== undefined,
	);
	return new Request(`${OWN}/somewhere`, { method, headers: given });
}

const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
const TYPES = [
	undefined,
	"application/x-www-form-urlencoded",
	"multipart/form-data; boundary=x",
	"Text/Plain ;charset=utf-8",
	"text/ping",
	"application/x-sveltekit-formdata",
	"application/json",
	"application/octet-stream",
];
const ORIGINS = [undefined, "null", OWN, FOREIGN];

describe("mayBeForged", () => {
	it("tells what the framework's own check would refuse", () => {
		const seen = new Set<boolean>();
		for (const method of METHODS) {
			for (const type of TYPES) {
				for (const origin of ORIGINS) {
					const candidate = request(method, { "content-type": type, origin });
					const forged = mayBeForged(candidate, OWN);
					expect(
						forged,
						`${method} ${type ?? "no type"} from ${origin ?? "nowhere"}`,
					).toBe(
						is_csrf_forbidden({
							request: candidate,
							request_origin: candidate.headers.get("origin"),
							self_origin: OWN,
							trusted_origins: [],
						}),
					);
					seen.add(forged);
				}
			}
		}
		expect(seen).toEqual(new Set([true, false]));
	});
});

describe("originCheck", () => {
	const ANSWER = new Response("answered");
	const run = (
		candidate: Request,
		{ enabled = true, exempt = false } = {},
	): Promise<Response> => {
		const takesWithoutOrigin = vi.fn(() => exempt);
		return Promise.resolve(
			originCheck({ enabled, takesWithoutOrigin })({
				event: { request: candidate, url: new URL(candidate.url) },
				resolve: async () => ANSWER,
			} as never),
		);
	};
	const form = (origin?: string, accept?: string) =>
		request("POST", {
			"content-type": "application/x-www-form-urlencoded",
			origin,
			accept,
		});

	it("lets the app's own forms through", async () => {
		expect(await run(form(OWN))).toBe(ANSWER);
	});

	it("refuses a form of another website, as text or as JSON", async () => {
		const refused = await run(form(FOREIGN));
		expect(refused.status).toBe(403);
		expect(await refused.text()).toBe(
			"Cross-site POST form submissions are forbidden",
		);
		const asJson = await run(form(FOREIGN, "application/json"));
		expect(asJson.status).toBe(403);
		expect(await asJson.json()).toEqual({
			message: "Cross-site POST form submissions are forbidden",
		});
	});

	it("lets a form without an origin through only where it is taken", async () => {
		expect((await run(form())).status).toBe(403);
		expect(await run(form(), { exempt: true })).toBe(ANSWER);
	});

	it("refuses another website also where a form without an origin is taken", async () => {
		expect((await run(form(FOREIGN), { exempt: true })).status).toBe(403);
		expect((await run(form("null"), { exempt: true })).status).toBe(403);
	});

	it("checks nothing in development", async () => {
		expect(await run(form(FOREIGN), { enabled: false })).toBe(ANSWER);
	});
});
