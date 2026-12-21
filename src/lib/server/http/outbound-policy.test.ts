import { describe, expect, it } from "vitest";
import {
	grantFor,
	readOutboundPolicy,
	NO_OUTBOUND_POLICY,
	OutboundPolicyError,
	parseOutboundPolicy,
} from "./outbound-policy.ts";

/** The problems a list is refused for, or an empty array when it is valid. */
function problemsOf(value: string): string[] {
	try {
		parseOutboundPolicy(value);
		return [];
	} catch (error) {
		if (error instanceof OutboundPolicyError) return [...error.problems];
		throw error;
	}
}

describe("the outbound allow-list", () => {
	it("is off when unset or blank", () => {
		for (const value of [undefined, "", "   "]) {
			expect(parseOutboundPolicy(value)).toEqual(NO_OUTBOUND_POLICY);
		}
	});

	it("reads 0, 1, true and false as host names, not as switches", () => {
		expect(parseOutboundPolicy("true,false")).toEqual({
			privateAll: false,
			httpAll: false,
			hosts: [
				{ host: "true", subdomains: false, port: undefined, plainHttp: false },
				{ host: "false", subdomains: false, port: undefined, plainHttp: false },
			],
		});
		// A bare number is an IPv4 shorthand to the URL parser (`1` is `0.0.0.1`), so it is refused.
		expect(problemsOf("1")).toHaveLength(1);
		expect(problemsOf("0")).toHaveLength(1);
		expect(
			grantFor(parseOutboundPolicy("true"), new URL("https://true/")).named,
		).toBe(true);
	});

	it("reads * as every private address and http://* as plain HTTP to every host", () => {
		expect(parseOutboundPolicy("*")).toEqual({
			...NO_OUTBOUND_POLICY,
			privateAll: true,
		});
		expect(parseOutboundPolicy("http://*")).toEqual({
			...NO_OUTBOUND_POLICY,
			httpAll: true,
		});
		expect(parseOutboundPolicy("*, http://*")).toEqual({
			privateAll: true,
			httpAll: true,
			hosts: [],
		});
	});

	it("reads a comma-separated list of hosts, with plain HTTP only where http:// is written", () => {
		expect(
			parseOutboundPolicy(
				"mycalendar1, http://external.com:8080,[FD00::5]:8443",
			),
		).toEqual({
			privateAll: false,
			httpAll: false,
			hosts: [
				{
					host: "mycalendar1",
					subdomains: false,
					port: undefined,
					plainHttp: false,
				},
				{
					host: "external.com",
					subdomains: false,
					port: 8080,
					plainHttp: true,
				},
				{ host: "[fd00::5]", subdomains: false, port: 8443, plainHttp: false },
			],
		});
	});

	it("reads an https:// prefix as the default, and a subdomain entry as its suffix", () => {
		expect(
			parseOutboundPolicy("https://Cal.Example.org,*.example.com").hosts,
		).toEqual([
			{
				host: "cal.example.org",
				subdomains: false,
				port: undefined,
				plainHttp: false,
			},
			{
				host: "example.com",
				subdomains: true,
				port: undefined,
				plainHttp: false,
			},
		]);
	});

	it("reads an IPv4 address as a host", () => {
		expect(parseOutboundPolicy("10.0.0.5").hosts).toEqual([
			{
				host: "10.0.0.5",
				subdomains: false,
				port: undefined,
				plainHttp: false,
			},
		]);
	});

	it("refuses every invalid entry and names each problem", () => {
		expect(problemsOf("https://*")).toHaveLength(1);
		expect(problemsOf("ftp://files.example")).toHaveLength(1);
		expect(problemsOf("host/path")).toHaveLength(1);
		expect(problemsOf("user@host")).toHaveLength(1);
		expect(problemsOf("fd00::5")).toHaveLength(1);
		expect(problemsOf("host:0")).toHaveLength(1);
		expect(problemsOf("host:65536")).toHaveLength(1);
		expect(problemsOf("*.10.0.0.5")).toHaveLength(1);
		expect(problemsOf("https://")).toHaveLength(1);
		expect(problemsOf("a b")).toHaveLength(1);
		expect(problemsOf("a,,b")).toHaveLength(1);
		expect(problemsOf("256.1.1.1")).toHaveLength(1);
		expect(problemsOf("1,good.example")).toHaveLength(1);
		expect(problemsOf("ok.example,host/x,bad:0")).toHaveLength(2);
	});

	it("reports the value of a refused entry, not the whole list", () => {
		expect(problemsOf("ok.example,host/x")[0]).toContain("host/x");
	});
});

describe("the grant of a URL under a list", () => {
	const url = (value: string) => new URL(value);

	it("names a host that an entry lists, with or without a port", () => {
		const policy = parseOutboundPolicy("mycalendar1,mycalendar2:8443");
		expect(grantFor(policy, url("https://mycalendar1/dav"))).toEqual({
			named: true,
			plainHttp: false,
		});
		expect(grantFor(policy, url("https://mycalendar1:9000/"))).toEqual({
			named: true,
			plainHttp: false,
		});
		expect(grantFor(policy, url("https://mycalendar2:8443/"))).toEqual({
			named: true,
			plainHttp: false,
		});
		expect(grantFor(policy, url("https://mycalendar2/"))).toEqual({
			named: false,
			plainHttp: false,
		});
	});

	it("matches the default port of the scheme against an entry that names it", () => {
		const policy = parseOutboundPolicy(
			"host.example:443,http://plain.example:80",
		);
		expect(grantFor(policy, url("https://host.example/")).named).toBe(true);
		expect(grantFor(policy, url("https://host.example:8443/")).named).toBe(
			false,
		);
		expect(grantFor(policy, url("http://plain.example/")).named).toBe(true);
	});

	it("grants plain HTTP only to the host that an http:// entry names", () => {
		const policy = parseOutboundPolicy("http://mycalendar1,mycalendar2");
		expect(grantFor(policy, url("http://mycalendar1/"))).toEqual({
			named: true,
			plainHttp: true,
		});
		expect(grantFor(policy, url("http://mycalendar2/"))).toEqual({
			named: true,
			plainHttp: false,
		});
		expect(grantFor(policy, url("http://elsewhere.example/"))).toEqual({
			named: false,
			plainHttp: false,
		});
	});

	it("grants plain HTTP to every host under http://*, without naming a private host", () => {
		const policy = parseOutboundPolicy("http://*");
		expect(grantFor(policy, url("http://anywhere.example/"))).toEqual({
			named: false,
			plainHttp: true,
		});
	});

	it("matches subdomains under a *. entry, and not the apex or a look-alike", () => {
		const policy = parseOutboundPolicy("*.example.com");
		expect(grantFor(policy, url("https://a.example.com/")).named).toBe(true);
		expect(grantFor(policy, url("https://a.b.example.com/")).named).toBe(true);
		expect(grantFor(policy, url("https://example.com/")).named).toBe(false);
		expect(grantFor(policy, url("https://evilexample.com/")).named).toBe(false);
	});

	it("matches an IPv6 literal by its bracketed form", () => {
		const policy = parseOutboundPolicy("http://[fd00::5]:8443");
		expect(grantFor(policy, url("http://[fd00::5]:8443/")).plainHttp).toBe(
			true,
		);
		expect(grantFor(policy, url("http://[fd00::5]/")).named).toBe(false);
	});

	it("grants nothing under the empty list", () => {
		expect(grantFor(NO_OUTBOUND_POLICY, url("https://host.example/"))).toEqual({
			named: false,
			plainHttp: false,
		});
	});
});

describe("the reading of an allow-list without throwing", () => {
	it("returns the valid part of the policy and every problem of the rest", () => {
		const { policy, problems } = readOutboundPolicy(
			"mycalendar1,host/x,ok.example,bad:0",
		);
		expect(policy.hosts.map((entry) => entry.host)).toEqual([
			"mycalendar1",
			"ok.example",
		]);
		expect(problems).toHaveLength(2);
	});

	it("returns the empty policy and no problems when unset", () => {
		expect(readOutboundPolicy(undefined)).toEqual({
			policy: NO_OUTBOUND_POLICY,
			problems: [],
		});
	});
});
