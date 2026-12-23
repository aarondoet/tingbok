/*
 * Where the context help of the app leads: for each topic, the page and the section of the documentation. The
 * anchors are those every language shares; a test checks that each one exists.
 */
export const HELP_TOPICS = {
	editors: "/docs/editors",
	publishing: "/docs/publishing#before-you-publish",
	templates: "/docs/publishing#pdf-templates",
	history: "/docs/history",
	meetingTypes: "/docs/meeting-types",
	permissions: "/docs/permissions",
	plugins: "/docs/installing-plugins#enabling-a-plugin",
	searchEngines: "/docs/search-engines",
	apiKeys: "/docs/api-keys",
	webhooks: "/docs/webhooks",
	dataExport: "/docs/data-export",
} as const;

export type HelpTopic = keyof typeof HELP_TOPICS;
