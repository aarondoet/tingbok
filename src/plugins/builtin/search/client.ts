import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import PublicSearchField from "./PublicSearchField.svelte";
import SearchAdminPanel from "./SearchAdminPanel.svelte";
import SearchField from "./SearchField.svelte";
import SearchPage from "./SearchPage.svelte";
import TypeSettings from "./TypeSettings.svelte";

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
