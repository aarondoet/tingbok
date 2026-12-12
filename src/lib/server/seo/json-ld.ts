/*
 * JSON-LD for public pages (§10.9): one `@graph` with the site, the organisation and, for a protocol,
 * its report, series, event, breadcrumbs and stored PDF. Everything comes from public-safe values.
 */
import type { Temporal } from "#lib/time/temporal.ts";

type Node = Record<string, unknown>;

const ESCAPES: Record<string, string> = {
	"<": "\\u003c",
	">": "\\u003e",
	"&": "\\u0026",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029",
};

/** `JSON.stringify` that no value can use to close the script element. */
export function serializeJsonLd(nodes: readonly Node[]): string {
	return JSON.stringify({
		"@context": "https://schema.org",
		"@graph": nodes,
	}).replace(/[<>&\u2028\u2029]/g, (char) => ESCAPES[char]!);
}

export type SiteNodes = {
	siteName: string;
	/** `PUBLIC_URL`, the origin. */
	origin: string;
	/** The absolute URL of the site image. */
	imageUrl: string;
};

const ORGANIZATION = (origin: string) => `${origin}/#organization`;
const WEBSITE = (origin: string) => `${origin}/#website`;

/** `WebSite` and its publisher, on every public page. */
export function siteNodes({ siteName, origin, imageUrl }: SiteNodes): Node[] {
	return [
		{
			"@type": "Organization",
			"@id": ORGANIZATION(origin),
			name: siteName,
			url: `${origin}/`,
			logo: imageUrl,
		},
		{
			"@type": "WebSite",
			"@id": WEBSITE(origin),
			name: siteName,
			url: `${origin}/`,
			publisher: { "@id": ORGANIZATION(origin) },
		},
	];
}

export type ProtocolNodes = {
	origin: string;
	siteName: string;
	canonical: string;
	/** The page title. */
	name: string;
	typeName: string;
	typeUrl?: string;
	/** Wall-clock start and end, converted with the resolved zone; plain dates when `dateOnly`. */
	start: Temporal.PlainDateTime;
	end?: Temporal.PlainDateTime;
	dateOnly: boolean;
	timeZone: string;
	/** The front-matter `location`, only when the type declares it as a text field. */
	location?: string;
	publishedAt: Temporal.Instant;
	modifiedAt: Temporal.Instant;
	/** The absolute URL of the stored public PDF. */
	pdfUrl: string;
};

/** The wall-clock value as ISO 8601 with offset, or a plain date. */
function wall(
	value: Temporal.PlainDateTime,
	dateOnly: boolean,
	timeZone: string,
): string {
	if (dateOnly) return value.toPlainDate().toString();
	return value
		.toZonedDateTime(timeZone)
		.toString({ smallestUnit: "second", timeZoneName: "never" });
}

/** The nodes of a public protocol page: Report, CreativeWorkSeries, Event, MediaObject, BreadcrumbList. */
export function protocolNodes(input: ProtocolNodes): Node[] {
	const publisher = { "@id": ORGANIZATION(input.origin) };
	const seriesId = `${input.canonical}#series`;
	const eventId = `${input.canonical}#event`;
	const event: Node = {
		"@type": "Event",
		"@id": eventId,
		name: input.name,
		startDate: wall(input.start, input.dateOnly, input.timeZone),
		organizer: publisher,
	};
	if (input.end) {
		event.endDate = wall(input.end, input.dateOnly, input.timeZone);
	}
	if (input.location) {
		event.location = { "@type": "Place", name: input.location };
	}
	return [
		{
			"@type": "Report",
			"@id": `${input.canonical}#report`,
			name: input.name,
			url: input.canonical,
			datePublished: input.publishedAt.toString(),
			dateModified: input.modifiedAt.toString(),
			publisher,
			isPartOf: { "@id": seriesId },
			about: { "@id": eventId },
			associatedMedia: {
				"@type": "MediaObject",
				contentUrl: input.pdfUrl,
				encodingFormat: "application/pdf",
			},
		},
		{ "@type": "CreativeWorkSeries", "@id": seriesId, name: input.typeName },
		event,
		{
			"@type": "BreadcrumbList",
			itemListElement: [
				{
					"@type": "ListItem",
					position: 1,
					name: input.siteName,
					item: `${input.origin}/`,
				},
				{
					"@type": "ListItem",
					position: 2,
					name: input.typeName,
					...(input.typeUrl ? { item: input.typeUrl } : {}),
				},
				{
					"@type": "ListItem",
					position: 3,
					name: input.name,
					item: input.canonical,
				},
			],
		},
	];
}
