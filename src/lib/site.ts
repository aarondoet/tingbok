/** The site's name while the instance setting is not at hand (the setting is `seo.siteName`). */
export const SITE_NAME = "Tingbok";

/** The document title of a page: "<page title> · <site name>", or the site name alone. */
export const documentTitle = (
	title?: string,
	siteName: string = SITE_NAME,
): string => (title ? `${title} · ${siteName}` : siteName);

/** The document title of the page whose load data is `data` (its `title` is a message, when it has one). */
export const documentTitleOf = (data: {
	title?: () => string;
	siteName?: string;
}): string => documentTitle(data.title?.(), data.siteName);
