import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Sample from "./Sample.svelte";
import SampleEnd from "./SampleEnd.svelte";
import type {} from "./types.ts";

export default defineClient(({ ui }) => {
	ui.slot("external:sample/sample.end", SampleEnd);
	ui.route("/sample", Sample, { public: true, title: m.title });
});
