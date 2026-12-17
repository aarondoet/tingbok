import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import PublicSearchPage from "./PublicSearchPage.svelte";
import SearchField from "./SearchField.svelte";
import SearchPage from "./SearchPage.svelte";

// The signed-in search page under /x/builtin/search, and the anonymous one under /p/x/builtin/search.
export default defineClient(({ ui }) => {
	ui.route("/", SearchPage, { title: m.page_title });
	ui.route("/", PublicSearchPage, { title: m.page_title, public: true });
	ui.navItem({ label: m.nav_search, href: "/x/builtin/search", order: 40 });
	ui.slot("nav.main", SearchField, { order: 40 });
});
