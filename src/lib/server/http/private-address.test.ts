import { describe, expect, it } from "vitest";
import { isPrivateAddress, isPrivateIPv4 } from "./private-address.ts";

describe("the private address check (SSRF guard)", () => {
	it.each([
		"0.0.0.0",
		"10.1.2.3",
		"100.64.0.1",
		"127.0.0.1",
		"169.254.169.254",
		"172.16.0.1",
		"172.31.255.255",
		"192.168.1.1",
		"192.0.2.1",
		"198.18.0.1",
		"203.0.113.9",
		"224.0.0.1",
		"255.255.255.255",
	])("treats IPv4 %s as private", (address) => {
		expect(isPrivateIPv4(address)).toBe(true);
		expect(isPrivateAddress(address)).toBe(true);
	});

	it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "93.184.216.34"])(
		"treats IPv4 %s as public",
		(address) => {
			expect(isPrivateAddress(address)).toBe(false);
		},
	);

	it.each([
		"::",
		"::1",
		"fc00::1",
		"fd12:3456::1",
		"fe80::1",
		"ff02::1",
		"2001:db8::1",
		"::ffff:10.0.0.1",
		"::ffff:127.0.0.1",
		"64:ff9b::1",
		"0:0:0:0:0:0:0:1",
	])("treats IPv6 %s as private", (address) => {
		expect(isPrivateAddress(address)).toBe(true);
	});

	it.each(["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"])(
		"treats IPv6 %s as public",
		(address) => {
			expect(isPrivateAddress(address)).toBe(false);
		},
	);

	it("refuses a value that is not an IP address", () => {
		expect(isPrivateAddress("example.org")).toBe(true);
	});

	it("reads an IPv6 address with a leading or inner :: and an IPv4 tail", () => {
		expect(isPrivateAddress("2a00:1450::")).toBe(false);
		expect(isPrivateAddress("2a00::1:2:3:4")).toBe(false);
		expect(isPrivateAddress("2a00::0.0.0.1")).toBe(false);
	});
});
