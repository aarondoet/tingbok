/* The addresses of the plugin's pages. */
const PAGES = "/x/tingbok/polls";

const query = (values: Record<string, string>) =>
	new URLSearchParams(values).toString();

export const LIST_PAGE = PAGES;
export const NEW_PAGE = `${PAGES}/new`;

export const pollPage = (id: string): string =>
	`${PAGES}/poll?${query({ id })}`;

/** Where somebody answers without signing in: with a personal link or with the shared one. */
export const answerPage = (token: string): string =>
	`/p${PAGES}/answer?${query({ token })}`;
