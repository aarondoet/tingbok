/*
 * The OpenAPI 3.1 document of the REST API, generated from the core operations and the active plugin
 * routes. Schemas come from the same Valibot definitions the router validates with, converted to
 * JSON Schema (draft 2020-12); the Temporal codecs become their string formats.
 */
import {
	toJsonSchema,
	type JsonSchema,
	type OverrideSchemaContext,
} from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";
import type { RegisteredRoute } from "@tingbok/plugin-sdk/runtime/server";
import { Temporal } from "#lib/time/temporal.ts";
import { ERROR_SCHEMA, type ApiOperation } from "./operations.ts";

/** The path every API route is served under. */
export const API_PREFIX = "/api/v1";

/** The formats of the Temporal values, by the class their codec accepts. */
const TEMPORAL_FORMATS = new Map<unknown, JsonSchema>([
	[Temporal.Instant, { type: "string", format: "date-time" }],
	[Temporal.PlainDate, { type: "string", format: "date" }],
	[
		Temporal.PlainDateTime,
		{
			type: "string",
			description: "A wall-clock date and time, YYYY-MM-DDTHH:mm[:ss]",
		},
	],
	[Temporal.Duration, { type: "string", format: "duration" }],
]);

/** The class of a Temporal codec's instance branch, or undefined for any other schema. */
function temporalFormatOf(schema: unknown): JsonSchema | undefined {
	const node = schema as {
		type?: string;
		class?: unknown;
		options?: unknown[];
	};
	if (node.type === "instance") return TEMPORAL_FORMATS.get(node.class);
	if (node.type === "union" && Array.isArray(node.options)) {
		return temporalFormatOf(node.options[0]);
	}
	return undefined;
}

/** Converts a Valibot schema to a JSON Schema without `$schema` (the document declares its dialect once). */
export function jsonSchemaOf(schema: GenericSchema): JsonSchema {
	const converted = toJsonSchema(schema, {
		target: "draft-2020-12",
		// The Temporal codecs pipe a string through a `check` and a `transform`, which have no JSON Schema
		// form. Their instance branch is replaced by the override below, so those actions are left out of the
		// document; valibot still runs them when it validates a request.
		ignoreActions: ["check", "transform"],
		overrideSchema: (context: OverrideSchemaContext) =>
			temporalFormatOf(context.valibotSchema),
	});
	const rest: JsonSchema & { $schema?: string } = { ...converted };
	delete rest.$schema;
	return rest;
}

/** A segment of a route path, as the registry keeps it. */
type Segment = { literal: string } | { param: string };

/** The OpenAPI operationId of a method and path: unique, since a path has one operation per method. */
export function operationIdOf(method: string, path: string): string {
	const words = path
		.split(/[/{}-]+/)
		.filter((word) => word !== "")
		.map((word) => word[0]!.toUpperCase() + word.slice(1));
	return `${method.toLowerCase()}${words.join("")}`;
}

/** A path parameter per `{name}` of the path, with the schema of its parameter object (all strings). */
function pathParameters(names: readonly string[]) {
	return names.map((name) => ({
		name,
		in: "path",
		required: true,
		schema: { type: "string" },
	}));
}

/**
 * The parameters of an object schema, as query parameters (`in: query`) or path parameters
 * (`in: path`, for the names in the path only).
 */
function parametersOf(
	schema: GenericSchema,
	location: "query",
): Array<Record<string, unknown>> {
	const converted = jsonSchemaOf(schema) as {
		properties?: Record<string, JsonSchema>;
		required?: string[];
	};
	// A set of no names when the schema has no required property (`new Set(undefined)` is empty).
	const required = new Set(converted.required);
	return Object.entries(converted.properties ?? {}).map(([name, property]) => ({
		name,
		in: location,
		required: required.has(name),
		schema: property,
	}));
}

/** The error answers every operation may give, by status. */
function errorResponses() {
	const error = { $ref: "#/components/schemas/Error" };
	return {
		400: {
			description: "The input is not valid.",
			content: { "application/json": { schema: error } },
		},
		401: {
			description: "Signing in or a valid API key is required.",
			content: { "application/json": { schema: error } },
		},
		403: {
			description: "The caller lacks the permission.",
			content: { "application/json": { schema: error } },
		},
		404: {
			description: "Not found, or not visible to the caller.",
			content: { "application/json": { schema: error } },
		},
		429: {
			description: "A rate limit was reached; see Retry-After.",
			content: { "application/json": { schema: error } },
		},
	};
}

/** The security requirements of an operation: a key, a session, or anyone. */
const SECURITY_ANY = [{ bearerAuth: [] }, { cookieAuth: [] }, {}];

type OperationObject = Record<string, unknown>;

/** The OpenAPI operation object of a core operation. */
function coreOperation(op: ApiOperation): OperationObject {
	const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!);
	const success = op.download
		? {
				description:
					"The file, with its own type: an image inline, any other type as a download.",
				content: {
					"application/octet-stream": {
						schema: { type: "string", format: "binary" },
					},
				},
			}
		: op.text
			? {
					description: "The protocol's text.",
					content: { "text/markdown": { schema: { type: "string" } } },
				}
			: {
					description: "The result.",
					content: {
						"application/json": {
							schema: jsonSchemaOf(op.response!),
						},
					},
				};
	// A write needs an API key: a session or a visitor cannot write (no cookie-authenticated POST).
	const write = op.method === "POST";
	return {
		operationId: operationIdOf(op.method, op.path),
		tags: [op.tag],
		summary: op.summary,
		description: `Requires the permission \`${op.permission}\`. An API key needs that permission among its scopes.${write ? " Writes need an API key: a session cookie is refused." : ""}`,
		"x-permission": op.permission,
		parameters: [...pathParameters(names), ...parametersOf(op.query, "query")],
		...(op.body
			? {
					requestBody: {
						required: true,
						content: { "application/json": { schema: jsonSchemaOf(op.body) } },
					},
				}
			: {}),
		security: write ? [{ bearerAuth: [] }] : SECURITY_ANY,
		responses: { 200: success, ...errorResponses() },
	};
}

/** The OpenAPI operation object of an active plugin route. */
function pluginOperation(route: RegisteredRoute): OperationObject {
	const { route: def } = route;
	const names = route.segments.flatMap((segment) =>
		"param" in segment ? [segment.param] : [],
	);
	const operation: OperationObject = {
		operationId: operationIdOf(route.method, pluginPathOf(route)),
		tags: [`plugin ${route.plugin}`],
		summary: `${route.method} ${route.path} of ${route.plugin}`,
		parameters: pathParameters(names),
		responses: {
			200: def.output
				? {
						description: "The route's answer.",
						content: {
							"application/json": { schema: jsonSchemaOf(def.output) },
						},
					}
				: { description: "The route's answer (no body is declared)." },
			...errorResponses(),
		},
	};
	if (def.permission !== undefined) {
		operation["x-permission"] = def.permission;
		operation.security = [{ cookieAuth: [] }];
		operation.description = `Requires the permission \`${def.permission}\` (a signed-in user; API keys are not accepted).`;
	} else if (def.auth === "token") {
		operation.security = [{ bearerAuth: [] }];
		operation.description =
			"Requires an API key with the scope the route declares.";
	} else {
		operation.security = [];
		operation.description = "Open to anyone.";
	}
	if (def.body === "raw" || def.body === "form") {
		operation.requestBody = {
			required: true,
			description: `At most ${def.maxBytes} bytes.`,
			content:
				def.body === "raw"
					? { "*/*": { schema: { type: "string", format: "binary" } } }
					: {
							"multipart/form-data": { schema: { type: "object" } },
							"application/x-www-form-urlencoded": {
								schema: { type: "object" },
							},
						},
		};
		(operation.responses as Record<number, unknown>)[413] = {
			description: "The body is too large.",
			content: {
				"application/json": { schema: { $ref: "#/components/schemas/Error" } },
			},
		};
	} else if (def.input) {
		if (route.method === "GET") {
			(operation.parameters as unknown[]).push(
				...parametersOf(def.input, "query"),
			);
		} else {
			operation.requestBody = {
				required: true,
				content: { "application/json": { schema: jsonSchemaOf(def.input) } },
			};
		}
	}
	return operation;
}

/** The API path of a plugin route, with `{name}` for each parameter. */
function pluginPathOf(route: RegisteredRoute): string {
	const [namespace, name] = route.plugin.split(":");
	const segments = (route.segments as Segment[]).map((segment) =>
		"literal" in segment ? segment.literal : `{${segment.param}}`,
	);
	return `${API_PREFIX}/plugins/${namespace}/${name}${segments.map((s) => `/${s}`).join("")}`;
}

/** The OpenAPI 3.1 document: the core operations under `/api/v1`, then the active plugin routes. */
export function buildOpenApiDocument(input: {
	operations: readonly ApiOperation[];
	routes: readonly RegisteredRoute[];
	version: string;
}): Record<string, unknown> {
	const paths: Record<string, Record<string, OperationObject>> = {};
	const add = (path: string, method: string, operation: OperationObject) => {
		paths[path] ??= {};
		paths[path][method.toLowerCase()] = operation;
	};
	for (const op of input.operations) {
		add(`${API_PREFIX}${op.path}`, op.method, coreOperation(op));
	}
	for (const route of input.routes) {
		add(pluginPathOf(route), route.method, pluginOperation(route));
	}
	const tags = [
		...new Set(
			Object.values(paths).flatMap((methods) =>
				Object.values(methods).flatMap((op) => op.tags as string[]),
			),
		),
	]
		.sort()
		.map((name) => ({ name }));
	return {
		openapi: "3.1.0",
		info: {
			title: "Tingbok REST API",
			version: input.version,
			description:
				"The REST API of a Tingbok instance. Authenticate with an API key (`Authorization: Bearer <key>`) or a signed-in session. Each operation names the permission it needs.",
		},
		tags,
		paths,
		components: {
			schemas: {
				Error: jsonSchemaOf(ERROR_SCHEMA),
			},
			securitySchemes: {
				bearerAuth: {
					type: "http",
					scheme: "bearer",
					description: "An API key, created by an admin.",
				},
				cookieAuth: {
					type: "apiKey",
					in: "cookie",
					name: "tingbok.session_token",
					description:
						"The session cookie of a signed-in user (over HTTPS its name starts with `__Secure-`).",
				},
			},
		},
	};
}
