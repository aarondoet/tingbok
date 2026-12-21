import { request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";
import { describe, expect, it } from "vitest";
import { connectionOf, requestFunctionOf } from "./pinned-request.ts";

describe("the connection of a pinned request", () => {
	it("uses the default port of the scheme when the URL names none", () => {
		expect(connectionOf(new URL("http://cal.example.org/dav"))).toEqual({
			protocol: "http:",
			hostname: "cal.example.org",
			port: 80,
			path: "/dav",
		});
		expect(connectionOf(new URL("https://hooks.example.org/in?x=1")).port).toBe(
			443,
		);
	});

	it("keeps a port that the URL names, and the query", () => {
		expect(connectionOf(new URL("http://cal.example.org:8080/a?b=c"))).toEqual({
			protocol: "http:",
			hostname: "cal.example.org",
			port: 8080,
			path: "/a?b=c",
		});
	});

	it("strips the brackets of an IPv6 literal", () => {
		expect(connectionOf(new URL("http://[fd00::5]:8443/")).hostname).toBe(
			"fd00::5",
		);
	});

	it("chooses the Node request function of the scheme", () => {
		expect(requestFunctionOf(new URL("http://a.example/"))).toBe(requestHttp);
		expect(requestFunctionOf(new URL("https://a.example/"))).toBe(requestHttps);
	});
});
