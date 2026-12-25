import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

/*
 * A fixture in the shape of an official plugin (`plugins/<name>/`). It takes every step an official plugin
 * takes: the checks, each test layer, the coverage gate and the installation through the image builder. It is
 * never released.
 */
export default definePlugin({
	id: "tingbok:sample",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "tingbok:sample.greet", scope: "global", label: m.permission_greet },
	],
});
