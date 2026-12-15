/*
 * Which IP addresses are not public (the SSRF guard, §12.3). An outgoing request to a user-chosen URL
 * must not reach the instance's own network, its loopback, link-local or metadata addresses. IPv4 is
 * checked against the reserved ranges, IPv6 against the global unicast range only, and an IPv4-mapped
 * IPv6 address is judged by its IPv4 part.
 */
import { isIP } from "node:net";

/** The IPv4 ranges that are not public, as `[first address, prefix length]`. */
const PRIVATE_V4: readonly (readonly [string, number])[] = [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
];

function ipv4ToInt(address: string): number {
	return address
		.split(".")
		.reduce((acc, octet) => acc * 256 + Number(octet), 0);
}

function inV4Range(
	address: number,
	[first, bits]: readonly [string, number],
): boolean {
	const size = 2 ** (32 - bits);
	const start = Math.floor(ipv4ToInt(first) / size) * size;
	return address >= start && address < start + size;
}

/** Whether an IPv4 address is outside the public range. */
export function isPrivateIPv4(address: string): boolean {
	const value = ipv4ToInt(address);
	return PRIVATE_V4.some((range) => inV4Range(value, range));
}

/** The eight 16-bit groups of an IPv6 address (an IPv4 tail counts as two groups). */
function ipv6Groups(address: string): number[] {
	const [head = "", tail] = address.split("::");
	const parse = (text: string): number[] => {
		if (text === "") return [];
		const groups: number[] = [];
		for (const part of text.split(":")) {
			if (part.includes(".")) {
				const v4 = ipv4ToInt(part);
				groups.push(Math.floor(v4 / 65536), v4 % 65536);
			} else {
				groups.push(Number.parseInt(part, 16));
			}
		}
		return groups;
	};
	if (tail === undefined) return parse(head);
	const left = parse(head);
	const right = parse(tail);
	return [
		...left,
		...new Array<number>(8 - left.length - right.length).fill(0),
		...right,
	];
}

/**
 * Whether an address may be contacted. Only IPv6 addresses in the global unicast range (2000::/3)
 * are public, except the documentation range 2001:db8::/32; an IPv4-mapped address is judged by its
 * IPv4 part. Anything that is not an IP address counts as private.
 */
export function isPrivateAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return isPrivateIPv4(address);
	if (family !== 6) return true;
	const groups = ipv6Groups(address);
	const mapped =
		groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
	if (mapped) {
		const v4 = groups[6]! * 65536 + groups[7]!;
		return isPrivateIPv4(
			[v4 >>> 24, (v4 >>> 16) & 255, (v4 >>> 8) & 255, v4 & 255].join("."),
		);
	}
	const first = groups[0]!;
	const globalUnicast = (first & 0xe000) === 0x2000;
	const documentation = first === 0x2001 && groups[1] === 0x0db8;
	return !globalUnicast || documentation;
}
