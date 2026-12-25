/* The addresses of the link into a room, of the join page, and of the sign-in page of the app. */

/** The page of a room: when it opens, and the link into it. */
export const joinPage = (protocolId: string, failed = false): string =>
	`/x/tingbok/online-meetings/join?${new URLSearchParams({
		protocol: protocolId,
		...(failed ? { failed: "1" } : {}),
	}).toString()}`;

/**
 * The link into a room. The same for everybody, so it is what cards, calendars and mails show; it sends whoever
 * opens it to the video server with a link of their own, or to a page that says what is missing.
 */
export const joinLink = (protocolId: string): string =>
	`/api/v1/plugins/tingbok/online-meetings/join/${encodeURIComponent(protocolId)}`;

/** The sign-in page, which leads back to the join page. */
export const signInPage = (protocolId: string): string =>
	`/login?${new URLSearchParams({ redirect: joinPage(protocolId) }).toString()}`;
