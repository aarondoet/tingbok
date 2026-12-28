/* The addresses of the plugin's pages and routes. */
const PAGES = "/x/tingbok/circulation";
const ROUTES = "/api/v1/plugins/tingbok/circulation";

const query = (values: Record<string, string>) =>
	new URLSearchParams(values).toString();

export const LIST_PAGE = PAGES;

export const resolutionPage = (number: string): string =>
	`${PAGES}/resolution?${query({ id: number })}`;

/** The form for a new resolution of a meeting type, or for the draft of one. */
export const draftPage = (typeId: string, number?: string): string =>
	`${PAGES}/edit?${query({ type: typeId, ...(number === undefined ? {} : { id: number }) })}`;

/** Where somebody votes who has no account. */
export const votePage = (token: string): string =>
	`/p${PAGES}/vote?${query({ token })}`;

export const filePath = (id: string, token?: string): string =>
	`${ROUTES}/files/${id}${token === undefined ? "" : `?${query({ token })}`}`;

export const uploadPath = (typeId: string, number: string): string =>
	`${ROUTES}/types/${typeId}/resolutions/${number}/files`;
