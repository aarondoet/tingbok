import { defineServer } from "@tingbok/plugin-sdk";
import { createHash } from "node:crypto";
import * as v from "valibot";
import { declared } from "./actions.js";
import manifest from "./manifest.js";
import { minutesOf } from "./minutes.js";

const answer = v.union([
	v.object({ path: v.string(), created: v.boolean() }),
	v.object({ problem: v.picklist(["no-minutes", "no-date"]) }),
]);

export default defineServer({
	manifest,
	actions: declared,
	setup: ({ actions, attachments, permissions, protocols, routes, types }) => {
		actions.define("targets", {
			...declared.targets,
			permission: "roadmap:import.use",
			handler: async () => {
				const targets: { id: string; name: string }[] = [];
				for (const { id, name } of await types.readable()) {
					const mayCreate = await permissions.allows({
						permission: "core:protocol.create",
						resource: { typeId: id },
					});
					if (mayCreate) targets.push({ id, name });
				}
				return targets;
			},
		});
		// Runs for the user who sends the files, so their rights decide about the protocol and its attachments.
		routes.add({
			method: "POST",
			path: "/types/:type",
			permission: "core:protocol.create",
			resource: ({ type }) => ({ typeId: type! }),
			body: "form",
			maxBytes: 500_000,
			output: answer,
			handler: async (form, { params }) => {
				const files = form
					.getAll("files")
					.filter((file) => file instanceof File);
				const source = files.find(({ name }) => name.endsWith(".md"));
				if (source === undefined) return { problem: "no-minutes" as const };
				const text = await source.text();
				const minutes = minutesOf(text);
				if (minutes === undefined) return { problem: "no-date" as const };
				const hash = createHash("sha256").update(text).digest("hex");
				const { protocolId, created } = await protocols.create({
					typeId: params.type!,
					// The same file again leads to the protocol it made before.
					originKey: `roadmap:import/${params.type}/${hash}`,
					...minutes,
				});
				for (const file of created ? files : []) {
					if (file === source) continue;
					await attachments.add({
						protocolId,
						name: file.name,
						access: "internal",
						mime: file.type,
						body: file.stream(),
					});
				}
				const { slug } = (await protocols.get(protocolId))!;
				return { path: `/protocols/${slug}`, created };
			},
		});
	},
});
