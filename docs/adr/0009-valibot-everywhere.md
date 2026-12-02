# ADR 0009: Valibot is the validation library everywhere

- Status: accepted
- Date: 2026-12-02

## Context

Input is validated in many places: remote functions, configuration, front matter, plugin settings and the REST API. SvelteKit remote functions accept any Standard Schema validator, and Drizzle ships Valibot schema helpers. One library everywhere means one way to write and reuse schemas.

## Decision

Valibot is used for all validation. Schemas are Standard Schema compliant, so SvelteKit, Drizzle and the JSON Schema generator (`@valibot/to-json-schema`, target draft 2020-12, for the API and plugin settings) consume them directly.

## Consequences

- Client and server share schemas (`*.schema.ts` next to remote functions), including `form.preflight` validation in the browser.
- Form fields arrive as strings, so form schemas transform them (dates through Temporal codecs).
- Custom metadata keys are copied verbatim into JSON Schema output, so they are named to be valid in OpenAPI.
