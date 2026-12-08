import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

/* A fixture for the image builder's smoke test (tests/fixtures/builder): built from a git repository. */
export default definePlugin({
	id: "fixture:budget",
	version: "0.1.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	permissions: [],
});
