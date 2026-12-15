import type { PageServerLoad } from "./$types";
import { describe, expect, it, vi } from "vitest";

const instance = vi.hoisted(() => ({
	apiDocument: vi.fn(() => ({
		paths: {
			"/api/v1/meeting-types": {
				get: {
					summary: "List",
					tags: ["meeting-types"],
					security: [{}],
					"x-permission": "core:meeting-type.read",
				},
			},
		},
	})),
}));
vi.mock("#lib/server/api/instance.ts", () => instance);

import { load } from "./+page.server.ts";

describe("the REST API documentation page", () => {
	it("loads the operations of the document, grouped by resource", () => {
		const data = (load as PageServerLoad)({} as never) as {
			groups: { tag: string; endpoints: { path: string; access: string }[] }[];
		};
		expect(data.groups).toEqual([
			{
				tag: "meeting-types",
				endpoints: [
					expect.objectContaining({
						path: "/api/v1/meeting-types",
						access: "anyone",
					}),
				],
			},
		]);
		expect(instance.apiDocument).toHaveBeenCalled();
	});
});
