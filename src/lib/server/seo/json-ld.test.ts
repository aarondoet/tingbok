import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { protocolNodes, serializeJsonLd, siteNodes } from "./json-ld.ts";

/** The part of the schema.org vocabulary the builder uses: types, their properties and the required ones. */
const VOCABULARY: Record<string, { properties: string[]; required: string[] }> =
	{
		Organization: {
			properties: ["name", "url", "logo"],
			required: ["name", "url"],
		},
		WebSite: {
			properties: ["name", "url", "publisher"],
			required: ["name", "url"],
		},
		Report: {
			properties: [
				"name",
				"url",
				"datePublished",
				"dateModified",
				"publisher",
				"isPartOf",
				"about",
				"associatedMedia",
			],
			required: ["name", "url", "datePublished"],
		},
		CreativeWorkSeries: { properties: ["name"], required: ["name"] },
		Event: {
			properties: ["name", "startDate", "endDate", "organizer", "location"],
			required: ["name", "startDate"],
		},
		MediaObject: {
			properties: ["contentUrl", "encodingFormat"],
			required: ["contentUrl", "encodingFormat"],
		},
		Place: { properties: ["name"], required: ["name"] },
		BreadcrumbList: {
			properties: ["itemListElement"],
			required: ["itemListElement"],
		},
		ListItem: {
			properties: ["position", "name", "item"],
			required: ["position", "name"],
		},
	};
const KEYWORDS = new Set(["@type", "@id", "@context", "@graph"]);

function check(node: unknown): void {
	if (Array.isArray(node)) return node.forEach(check);
	if (typeof node !== "object" || node === null) return;
	const record = node as Record<string, unknown>;
	const type = record["@type"];
	if (typeof type === "string") {
		const spec = VOCABULARY[type];
		expect(spec, `unknown type ${type}`).toBeDefined();
		for (const key of Object.keys(record)) {
			if (!KEYWORDS.has(key)) {
				expect(spec!.properties, `${type}.${key}`).toContain(key);
			}
		}
		for (const key of spec!.required) {
			expect(record, `${type} needs ${key}`).toHaveProperty(key);
		}
	}
	Object.values(record).forEach(check);
}

const input = {
	origin: "https://t.example.org",
	siteName: "Tingbok",
	canonical: "https://t.example.org/p/bm/bm-2026-12-07",
	name: "Board, 2026-12-07",
	typeName: "Board",
	start: Temporal.PlainDateTime.from("2026-12-07T19:00:00"),
	end: Temporal.PlainDateTime.from("2026-12-07T21:00:00"),
	dateOnly: false,
	timeZone: "Europe/Berlin",
	location: "Room 1",
	publishedAt: Temporal.Instant.from("2026-12-08T10:00:00Z"),
	modifiedAt: Temporal.Instant.from("2026-12-09T10:00:00Z"),
	pdfUrl: "https://t.example.org/p/bm/bm-2026-12-07/export.pdf",
};

describe("the JSON-LD graph", () => {
	it("uses only schema.org types and properties and carries the required ones", () => {
		const nodes = [
			...siteNodes({
				siteName: "Tingbok",
				origin: input.origin,
				imageUrl: `${input.origin}/og-default.png`,
			}),
			...protocolNodes(input),
		];
		check(nodes);
		check(protocolNodes({ ...input, location: undefined, end: undefined }));
		expect(JSON.parse(serializeJsonLd(nodes))["@graph"]).toHaveLength(6);
	});

	it("derives event times with the zone's offset, also across a DST change", () => {
		const event = (value: string) =>
			protocolNodes({
				...input,
				start: Temporal.PlainDateTime.from(value),
				end: undefined,
			}).find((node) => node["@type"] === "Event")!;
		expect(event("2026-03-28T19:00:00").startDate).toBe(
			"2026-03-28T19:00:00+01:00",
		);
		expect(event("2026-03-29T19:00:00").startDate).toBe(
			"2026-03-29T19:00:00+02:00",
		);
		expect(event("2026-10-24T19:00:00").startDate).toBe(
			"2026-10-24T19:00:00+02:00",
		);
		expect(event("2026-10-25T19:00:00").startDate).toBe(
			"2026-10-25T19:00:00+01:00",
		);
	});

	it("gives plain dates for a protocol without a time of day", () => {
		const event = protocolNodes({ ...input, dateOnly: true }).find(
			(node) => node["@type"] === "Event",
		)!;
		expect(event.startDate).toBe("2026-12-07");
		expect(event.endDate).toBe("2026-12-07");
	});

	it("keeps a script-closing title inert", () => {
		const text = serializeJsonLd([
			{
				"@type": "Place",
				name: "</script><script>alert(1)</script> & \u2028\u2029",
			},
		]);
		expect(text).not.toContain("<");
		expect(text).not.toContain(">");
		expect(text).not.toContain("&");
		expect(text).not.toMatch(/[\u2028\u2029]/);
		expect(JSON.parse(text)["@graph"][0].name).toBe(
			"</script><script>alert(1)</script> & \u2028\u2029",
		);
	});
});
