import { describe, expect, it } from "vitest";
import {
	resolveWebhookTarget,
	WebhookTargetError,
	type Resolver,
} from "./webhook-target.ts";

const publicResolver: Resolver = async () => [
	{ address: "93.184.216.34", family: 4 },
];
const privateResolver: Resolver = async () => [
	{ address: "10.0.0.5", family: 4 },
];

async function refusal(
	value: string,
	options: Parameters<typeof resolveWebhookTarget>[1],
) {
	try {
		await resolveWebhookTarget(value, options);
	} catch (error) {
		return error instanceof WebhookTargetError ? error.problem : error;
	}
	return "accepted";
}

describe("the webhook target check", () => {
	it("accepts an HTTPS URL whose host resolves to a public address", async () => {
		const target = await resolveWebhookTarget("https://hooks.example.org/in", {
			allowPrivate: false,
			resolve: publicResolver,
		});
		expect(target.address).toBe("93.184.216.34");
		expect(target.family).toBe(4);
		expect(target.url.pathname).toBe("/in");
	});

	it("refuses plain HTTP, a missing or malformed URL, and credentials", async () => {
		const options = { allowPrivate: false, resolve: publicResolver };
		expect(await refusal("http://hooks.example.org/", options)).toBe(
			"not-https",
		);
		expect(await refusal("not a url", options)).toBe("not-a-url");
		expect(await refusal("https://user:pw@hooks.example.org/", options)).toBe(
			"credentials",
		);
	});

	it("refuses a private host name that resolves to a private address", async () => {
		expect(
			await refusal("https://internal.example/", {
				allowPrivate: false,
				resolve: privateResolver,
			}),
		).toBe("private-address");
	});

	it("refuses a private IP literal, and an IPv6 literal in brackets", async () => {
		const options = { allowPrivate: false };
		expect(await refusal("https://127.0.0.1/", options)).toBe(
			"private-address",
		);
		expect(await refusal("https://[::1]/", options)).toBe("private-address");
		expect(
			await refusal("https://[2606:4700:4700::1111]/", {
				allowPrivate: false,
				resolve: publicResolver,
			}),
		).toBe("accepted");
	});

	it("accepts a private target only when the instance allows private targets", async () => {
		const target = await resolveWebhookTarget("https://10.0.0.5/hook", {
			allowPrivate: true,
			resolve: privateResolver,
		});
		expect(target.address).toBe("10.0.0.5");
	});

	it("refuses a host that does not resolve, or resolves to nothing", async () => {
		expect(
			await refusal("https://missing.example/", {
				allowPrivate: false,
				resolve: async () => {
					throw new Error("ENOTFOUND");
				},
			}),
		).toBe("unresolved");
		expect(
			await refusal("https://empty.example/", {
				allowPrivate: false,
				resolve: async () => [],
			}),
		).toBe("unresolved");
	});

	it("refuses when any one of several answers is private", async () => {
		expect(
			await refusal("https://mixed.example/", {
				allowPrivate: false,
				resolve: async () => [
					{ address: "93.184.216.34", family: 4 },
					{ address: "192.168.0.9", family: 4 },
				],
			}),
		).toBe("private-address");
	});

	it("uses the system resolver when none is given", async () => {
		expect(await refusal("https://localhost/", { allowPrivate: false })).toBe(
			"private-address",
		);
	});
});
