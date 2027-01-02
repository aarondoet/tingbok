import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const PublicSearchField = lazy(() => import("./PublicSearchField.svelte"));
const SearchAdminPanel = lazy(() => import("./SearchAdminPanel.svelte"));
const SearchField = lazy(() => import("./SearchField.svelte"));
const SearchPage = lazy(() => import("./SearchPage.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

// The search page under /x/builtin/search (signed in) and /p/x/builtin/search (public, when anonymous search is on).
export default defineClient(({ ui }) => {
	// One page for both frames: a public page is reached under /x/ (signed in) and /p/x/ (visitors).
	ui.route("/", SearchPage, { title: m.page_title, public: true });
	ui.navItem({ label: m.nav_search, href: "/x/builtin/search", order: 40 });
	ui.slot("nav.main", SearchField, { order: 40 });
	ui.slot("public.header", PublicSearchField, { order: 40 });
	ui.slot("type.form.section", TypeSettings, { order: 70 });
	ui.settingsPanel("admin", SearchAdminPanel);
});
