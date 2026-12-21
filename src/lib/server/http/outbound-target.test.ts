import { describe, expect, it } from "vitest";
import { NO_OUTBOUND_POLICY, parseOutboundPolicy } from "./outbound-policy.ts";
import {
	type Resolver,
	OutboundTargetError,
	resolveOutboundTarget,
} from "./outbound-target.ts";

const publicResolver: Resolver = async () => [
	{ address: "93.184.216.34", family: 4 },
];
const privateResolver: Resolver = async () => [
	{ address: "10.0.0.5", family: 4 },
];

async function refusal(
	value: string,
	options: Parameters<typeof resolveOutboundTarget>[1],
) {
	try {
		await resolveOutboundTarget(value, options);
	} catch (error) {
		return error instanceof OutboundTargetError ? error.problem : error;
	}
	return "accepted";
}

describe("the outgoing target check", () => {
	it("accepts an HTTPS URL whose host resolves to a public address", async () => {
		const target = await resolveOutboundTarget("https://hooks.example.org/in", {
			policy: NO_OUTBOUND_POLICY,
			resolve: publicResolver,
		});
		expect(target.address).toBe("93.184.216.34");
		expect(target.family).toBe(4);
		expect(target.url.pathname).toBe("/in");
	});

	it("refuses plain HTTP unless the list names the host for it", async () => {
		const options = { policy: NO_OUTBOUND_POLICY, resolve: publicResolver };
		expect(await refusal("http://hooks.example.org/", options)).toBe(
			"not-https",
		);
		expect(await refusal("ftp://hooks.example.org/", options)).toBe(
			"not-https",
		);
		expect(await refusal("not a url", options)).toBe("not-a-url");
		expect(await refusal("https://user:pw@hooks.example.org/", options)).toBe(
			"credentials",
		);
	});

	it("accepts plain HTTP to a host that an http:// entry names", async () => {
		const policy = parseOutboundPolicy("http://cal.example.org");
		const target = await resolveOutboundTarget("http://cal.example.org/dav", {
			policy,
			resolve: publicResolver,
		});
		expect(target.url.protocol).toBe("http:");
		expect(target.address).toBe("93.184.216.34");
	});

	it("refuses plain HTTP to a host that only a bare entry or another host names", async () => {
		const policy = parseOutboundPolicy("cal.example.org,http://other.example");
		expect(
			await refusal("http://cal.example.org/", {
				policy,
				resolve: publicResolver,
			}),
		).toBe("not-https");
		expect(
			await refusal("http://elsewhere.example/", {
				policy,
				resolve: publicResolver,
			}),
		).toBe("not-https");
	});

	it("accepts plain HTTP to every host under http://*", async () => {
		const policy = parseOutboundPolicy("http://*");
		expect(
			await refusal("http://anywhere.example/", {
				policy,
				resolve: publicResolver,
			}),
		).toBe("accepted");
	});

	it("keeps refusing a private host under http://* until the host or * is named", async () => {
		expect(
			await refusal("http://internal.example/", {
				policy: parseOutboundPolicy("http://*"),
				resolve: privateResolver,
			}),
		).toBe("private-address");
	});

	it("refuses a private host name that resolves to a private address", async () => {
		expect(
			await refusal("https://internal.example/", {
				policy: NO_OUTBOUND_POLICY,
				resolve: privateResolver,
			}),
		).toBe("private-address");
	});

	it("accepts a private address of a host that the list names, over https", async () => {
		const target = await resolveOutboundTarget("https://10.0.0.5/hook", {
			policy: parseOutboundPolicy("10.0.0.5"),
			resolve: privateResolver,
		});
		expect(target.address).toBe("10.0.0.5");
	});

	it("accepts a private host name that the list names, through its subdomain entry", async () => {
		expect(
			await refusal("https://cal.internal.example/", {
				policy: parseOutboundPolicy("*.internal.example"),
				resolve: privateResolver,
			}),
		).toBe("accepted");
	});

	it("refuses a private address of an unnamed host, even when another host is named", async () => {
		expect(
			await refusal("https://internal.example/", {
				policy: parseOutboundPolicy("mycalendar1"),
				resolve: privateResolver,
			}),
		).toBe("private-address");
	});

	it("accepts any private address when the list is *", async () => {
		const target = await resolveOutboundTarget("https://10.0.0.5/hook", {
			policy: parseOutboundPolicy("*"),
			resolve: privateResolver,
		});
		expect(target.address).toBe("10.0.0.5");
	});

	it("refuses a private IP literal, and an IPv6 literal in brackets", async () => {
		const options = { policy: NO_OUTBOUND_POLICY };
		expect(await refusal("https://127.0.0.1/", options)).toBe(
			"private-address",
		);
		expect(await refusal("https://[::1]/", options)).toBe("private-address");
		expect(
			await refusal("https://[2606:4700:4700::1111]/", {
				policy: NO_OUTBOUND_POLICY,
				resolve: publicResolver,
			}),
		).toBe("accepted");
	});

	it("names a private IPv6 literal by its bracketed form", async () => {
		const target = await resolveOutboundTarget("http://[fd00::5]:8080/", {
			policy: parseOutboundPolicy("http://[fd00::5]:8080"),
		});
		expect(target.family).toBe(6);
		expect(target.address).toBe("fd00::5");
	});

	it("refuses a host that does not resolve, or resolves to nothing", async () => {
		expect(
			await refusal("https://missing.example/", {
				policy: NO_OUTBOUND_POLICY,
				resolve: async () => {
					throw new Error("ENOTFOUND");
				},
			}),
		).toBe("unresolved");
		expect(
			await refusal("https://empty.example/", {
				policy: NO_OUTBOUND_POLICY,
				resolve: async () => [],
			}),
		).toBe("unresolved");
	});

	it("refuses when any one of several answers is private", async () => {
		expect(
			await refusal("https://mixed.example/", {
				policy: NO_OUTBOUND_POLICY,
				resolve: async () => [
					{ address: "93.184.216.34", family: 4 },
					{ address: "192.168.0.9", family: 4 },
				],
			}),
		).toBe("private-address");
	});

	it("uses the system resolver when none is given", async () => {
		expect(
			await refusal("https://localhost/", { policy: NO_OUTBOUND_POLICY }),
		).toBe("private-address");
	});
});
