/** A `Content-Disposition` filename: an ASCII fallback and the full name as RFC 5987 text. */
export function dispositionName(name: string): string {
	const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
	return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
