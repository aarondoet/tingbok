/** The head of a page as `SeoHead.svelte` renders it (§10.9). Pure data, safe to send to the browser. */
export type HeadTag = { name?: string; property?: string; content: string };

export type IconLink = {
	rel: string;
	href: string;
	type?: string;
	sizes?: string;
};

export type HeadData = {
	/** The whole document title; absent when the page sets its own (`DocumentTitle`, the app frame). */
	title?: string;
	description?: string;
	canonical: string;
	robots: string;
	tags: HeadTag[];
	/** The serialised JSON-LD, safe inside a script element. */
	jsonLd: string | undefined;
	icons: IconLink[];
};
