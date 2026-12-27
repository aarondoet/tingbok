import { validate } from "@scalar/openapi-parser";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { RegisteredRoute } from "@tingbok/plugin-sdk/runtime/server";
import {
	vDuration,
	vInstant,
	vPlainDate,
	vPlainDateTime,
} from "#lib/time/valibot.ts";
import {
	buildOpenApiDocument,
	jsonSchemaOf,
	operationIdOf,
} from "./openapi.ts";
import { CORE_OPERATIONS } from "./operations.ts";

/** A plugin route as the registry keeps it, with the declaration the test needs. */
function route(
	method: RegisteredRoute["method"],
	segments: RegisteredRoute["segments"],
	def: Record<string, unknown>,
): RegisteredRoute {
	const path = `/${segments.map((s) => ("literal" in s ? s.literal : `:${s.param}`)).join("/")}`;
	return {
		plugin: "builtin:mail" as RegisteredRoute["plugin"],
		method,
		path,
		segments,
		route: { handler: async () => undefined, ...def } as never,
	};
}

const ROUTES: RegisteredRoute[] = [
	route("GET", [{ literal: "items" }, { param: "id" }], {
		auth: "public",
		input: v.object({
			q: v.optional(v.string()),
			when: v.optional(vPlainDate()),
			key: v.string(),
		}),
		output: v.object({ ok: v.boolean() }),
	}),
	route("POST", [{ literal: "items" }], {
		auth: "token",
		input: v.object({ name: v.string() }),
	}),
	route("GET", [], {
		permission: "core:protocol.read",
	}),
	route("DELETE", [{ literal: "bare" }], { auth: "token" }),
	route("GET", [{ literal: "raw" }], { auth: "public", input: v.string() }),
];

const document = (): Record<string, unknown> =>
	buildOpenApiDocument({
		operations: CORE_OPERATIONS,
		routes: ROUTES,
		version: "1",
	});

type Doc = { paths: Record<string, Record<string, Record<string, unknown>>> };

describe("the OpenAPI document", () => {
	it("is a valid OpenAPI 3.1 document", async () => {
		const result = await validate(document());
		expect(result.valid, JSON.stringify(result.errors)).toBe(true);
	});

	it("lists every core operation under /api/v1 with its permission", () => {
		const paths = (document() as Doc).paths;
		expect(paths["/api/v1/meeting-types"]!.get).toMatchObject({
			"x-permission": "core:meeting-type.read",
			tags: ["meeting-types"],
		});
		expect(paths["/api/v1/protocols/{id}/markdown"]!.get).toMatchObject({
			"x-permission": "core:protocol.read",
		});
		expect(paths["/api/v1/protocols/{id}/markdown"]!.get!.parameters).toEqual([
			{ name: "id", in: "path", required: true, schema: { type: "string" } },
			expect.objectContaining({
				name: "version",
				in: "query",
				required: false,
			}),
		]);
	});

	it("documents the raw and form bodies of plugin routes with their limit", async () => {
		const content = (body: string) => {
			const path = route("POST", [{ literal: body }], {
				auth: "public",
				body,
				maxBytes: 2048,
			});
			const made = buildOpenApiDocument({
				operations: [],
				routes: [path],
				version: "1",
			});
			return {
				made,
				post: (made as Doc).paths[`/api/v1/plugins/builtin/mail/${body}`]!
					.post!,
			};
		};
		for (const [body, types] of [
			["raw", ["*/*"]],
			["form", ["multipart/form-data", "application/x-www-form-urlencoded"]],
		] as const) {
			const { made, post } = content(body);
			const requestBody = post.requestBody as {
				description: string;
				content: object;
			};
			expect(Object.keys(requestBody.content)).toEqual(types);
			expect(requestBody.description).toBe("At most 2048 bytes.");
			expect(post.responses).toHaveProperty("413");
			expect((await validate(made)).valid).toBe(true);
		}
	});

	it("documents the plugin routes by their mount point, with their parameters and bodies", () => {
		const paths = (document() as Doc).paths;
		const item = paths["/api/v1/plugins/builtin/mail/items/{id}"]!.get!;
		expect(item.security).toEqual([]);
		expect(item.parameters).toEqual(
			expect.arrayContaining([
				{ name: "id", in: "path", required: true, schema: { type: "string" } },
				expect.objectContaining({ name: "q", in: "query", required: false }),
				expect.objectContaining({ name: "key", in: "query", required: true }),
				expect.objectContaining({
					name: "when",
					in: "query",
					required: false,
					schema: expect.objectContaining({ format: "date" }),
				}),
			]),
		);
		expect(item.responses).toHaveProperty("200");
		const create = paths["/api/v1/plugins/builtin/mail/items"]!.post!;
		expect(create.requestBody).toMatchObject({ required: true });
		expect(create.security).toEqual([{ bearerAuth: [] }]);
		expect(paths["/api/v1/plugins/builtin/mail"]!.get).toMatchObject({
			"x-permission": "core:protocol.read",
			security: [{ cookieAuth: [] }],
		});
		expect(paths["/api/v1/plugins/builtin/mail/bare"]!.delete).toMatchObject({
			security: [{ bearerAuth: [] }],
		});
	});

	it("gives a GET route with a non-object input no query parameters", () => {
		const paths = (document() as Doc).paths;
		expect(paths["/api/v1/plugins/builtin/mail/raw"]!.get!.parameters).toEqual(
			[],
		);
	});

	it("gives each operation a unique operationId and no $schema keys", () => {
		const ids = Object.values((document() as Doc).paths).flatMap((methods) =>
			Object.values(methods).map((op) => op.operationId),
		);
		expect(new Set(ids).size).toBe(ids.length);
		expect(JSON.stringify(document())).not.toContain("$schema");
	});

	it("builds operation ids from the method and the path", () => {
		expect(operationIdOf("GET", "/api/v1/protocols/{id}/markdown")).toBe(
			"getApiV1ProtocolsIdMarkdown",
		);
	});
});

describe("Temporal values in the schemas", () => {
	it("gives each codec its JSON Schema string format", () => {
		expect(jsonSchemaOf(vPlainDate())).toMatchObject({
			type: "string",
			format: "date",
		});
		expect(jsonSchemaOf(vInstant())).toMatchObject({
			type: "string",
			format: "date-time",
		});
		expect(jsonSchemaOf(vDuration())).toMatchObject({
			type: "string",
			format: "duration",
		});
		expect(jsonSchemaOf(vPlainDateTime())).toMatchObject({
			type: "string",
			description: expect.stringContaining("wall-clock"),
		});
	});

	it("converts other schemas as they are", () => {
		expect(jsonSchemaOf(v.object({ a: v.number() }))).toMatchObject({
			type: "object",
			properties: { a: { type: "number" } },
		});
	});
});
