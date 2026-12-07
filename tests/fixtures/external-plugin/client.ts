import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Sample from "./Sample.svelte";

export default defineClient(({ ui }) => {
	ui.route("/sample", Sample, { public: true, title: m.title });
});
