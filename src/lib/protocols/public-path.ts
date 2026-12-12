/** The canonical path of a protocol's public page: `/p/<type short name, lower case>/<slug>`. */
export function publicPath(shortName: string, slug: string): string {
	return `/p/${shortName.toLowerCase()}/${slug}`;
}
