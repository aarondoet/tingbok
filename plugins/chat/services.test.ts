import { describe, expect, it, vi } from "vitest";
import { addressOf, post, type Target } from "./services.ts";

describe("the address of a channel", () => {
	it("is a web address without a user in it", () => {
		expect(addressOf("slack", " https://hooks.example.org/T1/B2#x ")).toBe(
			"https://hooks.example.org/T1/B2",
		);
		expect(addressOf("slack", "http://chat.lan/hooks/1")).toBe(
			"http://chat.lan/hooks/1",
		);
		for (const text of [
			"",
			"hooks.example.org/T1",
			"ftp://example.org/x",
			"https://anna@example.org/x",
			"https://:secret@example.org/x",
		]) {
			expect(addressOf("slack", text), text).toBeUndefined();
		}
	});

	it("leads to a stored configuration of an Apprise API", () => {
		expect(addressOf("apprise", "https://a.example.org/notify/board")).toBe(
			"https://a.example.org/notify/board",
		);
		expect(addressOf("apprise", "http://a.lan/sub/notify/board/")).toBeTruthy();
		for (const text of [
			"https://a.example.org/",
			"https://a.example.org/cfg/board",
			"https://a.example.org/notify/",
		]) {
			expect(addressOf("apprise", text), text).toBeUndefined();
		}
	});
});

describe("posting a message", () => {
	const slack: Target = {
		kind: "slack",
		address: "https://hooks.example.org/secret",
		tag: "",
	};
	const apprise = { ...slack, kind: "apprise" as const };
	const answering = (response: Response | Error) => ({
		fetch: vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>(
			async () => {
				if (response instanceof Error) throw response;
				return response;
			},
		),
	});
	const bodyOf = ({ fetch }: ReturnType<typeof answering>) =>
		JSON.parse(fetch.mock.calls[0]![1]!.body as string) as unknown;

	it("speaks the format of each service", async () => {
		const http = answering(new Response("ok"));
		expect(await post(http, slack, "Hello")).toBeUndefined();
		expect(bodyOf(http)).toEqual({ text: "Hello" });
		expect(http.fetch.mock.calls[0]![0]).toBe(slack.address);

		const all = answering(new Response("ok"));
		expect(await post(all, apprise, "Hello")).toBeUndefined();
		expect(bodyOf(all)).toEqual({
			body: "Hello",
			type: "info",
			format: "text",
		});
		const some = answering(new Response("ok"));
		await post(some, { ...apprise, tag: "board" }, "Hello");
		expect(bodyOf(some)).toMatchObject({ tag: "board" });
	});

	it("tells a refusal by its status, and how long to wait", async () => {
		const refusal = (status: number, headers?: Record<string, string>) =>
			post(
				answering(new Response(null, { status, ...(headers && { headers }) })),
				slack,
				"x",
			);
		expect(await refusal(204)).toBeUndefined();
		expect(await refusal(404)).toEqual({ problem: "status-404" });
		expect(await refusal(302)).toEqual({ problem: "status-302" });
		expect(await refusal(429, { "retry-after": "90" })).toEqual({
			problem: "status-429",
			waitSeconds: 90,
		});
		// A date instead of seconds is not used.
		expect(
			await refusal(503, { "retry-after": "Tue, 05 Jan 2027 10:00:00 GMT" }),
		).toEqual({ problem: "status-503" });
	});

	it("takes an empty answer of an Apprise API as a missing configuration", async () => {
		const empty = new Response(null, { status: 204 });
		expect(await post(answering(empty), apprise, "x")).toEqual({
			problem: "status-204",
		});
	});

	it("gives a code instead of an error, whose text could hold the address", async () => {
		const failed = (error: Error) => post(answering(error), slack, "x");
		expect(await failed(new Error(`connect ${slack.address}`))).toEqual({
			problem: "unreachable",
		});
		expect(
			await failed(
				Object.assign(new Error("refused"), { problem: "private-address" }),
			),
		).toEqual({ problem: "private-address" });
	});
});
