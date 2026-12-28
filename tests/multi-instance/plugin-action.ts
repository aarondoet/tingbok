import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "devalue";
import { expect } from "vitest";
import type { Instance } from "./harness.ts";
import { type Jar, PUBLIC_URL } from "./session.ts";

/** The address of the remote function `callPluginAction`, as the built client names it. */
export function actionPath(): string {
	const folder = "build/client/_app/immutable/chunks";
	for (const name of readdirSync(folder)) {
		if (!name.endsWith(".js")) continue;
		const id = /[a-z0-9]+\/callPluginAction/.exec(
			readFileSync(join(folder, name), "utf8"),
		);
		if (id) return `/_app/remote/${id[0]}`;
	}
	throw new Error("The build has no callPluginAction");
}

/** Calls the actions of a plugin on an instance, as its page does in a browser. */
export function pluginActions(
	plugin: string,
	{ cookies, address }: { cookies: Jar; address: string },
) {
	return async <T>(
		instance: Instance,
		name: string,
		input: object = {},
	): Promise<T> => {
		const response = await fetch(`${instance.url}${actionPath()}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: PUBLIC_URL,
				cookie: cookies.header(),
				"x-forwarded-for": address,
			},
			body: JSON.stringify({
				payload: Buffer.from(stringify({ plugin, name, input })).toString(
					"base64url",
				),
				refreshes: [],
			}),
		});
		const text = await response.text();
		expect(response.status, text).toBe(200);
		const answer = JSON.parse(text) as { type: string; data: string };
		expect(answer.type, text).toBe("result");
		return (parse(answer.data) as { _: T })._;
	};
}
