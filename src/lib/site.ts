/**
 * The site's name, shown in the header and in every page title. Fixed for now; it becomes an
 * instance setting with the search-engine and sharing settings.
 */
export const SITE_NAME = "Tingbok";

/** The document title of a page: "<page title> · <site name>", or the site name alone. */
export const documentTitle = (title?: string): string =>
	title ? `${title} · ${SITE_NAME}` : SITE_NAME;

/** The document title of the page whose load data is `data` (its `title` is a message, when it has one). */
export const documentTitleOf = (data: { title?: () => string }): string =>
	documentTitle(data.title?.());
