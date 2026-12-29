import { X509Certificate } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createRevocation, listAddresses } from "./revocation.ts";
import {
	makeAuthority,
	makeRevocationList,
} from "./tests/helpers/authority.ts";

const FIRST = "http://a.example/list.crl";
const SECOND = "http://b.example/list.crl";
const authority = makeAuthority({
	extensions: [
		"basicConstraints=critical,CA:TRUE",
		`crlDistributionPoints=URI:${FIRST},URI:${SECOND}`,
	].join("\n"),
});
const issuing = new Uint8Array(new X509Certificate(authority.issuing).raw);
const root = new Uint8Array(new X509Certificate(authority.root).raw);
const list = makeRevocationList(authority);

describe("the revocation lists", () => {
	it("are where a certificate says", () => {
		expect(listAddresses(issuing)).toEqual([FIRST, SECOND]);
		expect(listAddresses(root)).toEqual([]);
	});

	it("are not looked for where a certificate names no address", () => {
		const { issuing: other } = makeAuthority({
			extensions:
				"basicConstraints=critical,CA:TRUE\ncrlDistributionPoints=point\n[point]\nCRLissuer=dirName:name\n[name]\nCN=List",
		});
		expect(
			listAddresses(new Uint8Array(new X509Certificate(other).raw)),
		).toEqual([]);
	});

	it("are fetched once, from the first address that answers", async () => {
		const answers: Record<string, () => Response> = {
			[FIRST]: () => new Response("gone", { status: 404 }),
			[SECOND]: () => new Response(list),
		};
		const fetch = vi.fn(async (url: string | URL) => answers[String(url)]!());
		const log = vi.fn();
		const provider = createRevocation({ fetch }, log);
		expect(await provider.getCRL!(issuing)).toEqual(list);
		expect(await provider.getCRL!(issuing)).toEqual(list);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(log).toHaveBeenCalledExactlyOnceWith(FIRST, expect.any(Error));
	});

	it("are left out when there is none", async () => {
		const log = vi.fn();
		const provider = createRevocation(
			{ fetch: async () => new Response("a web page") },
			log,
		);
		expect(await provider.getCRL!(issuing)).toBeNull();
		expect(await provider.getCRL!(root)).toBeNull();
		expect(log).toHaveBeenCalledTimes(2);
	});
});
