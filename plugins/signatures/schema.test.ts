import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import * as v from "valibot";
import manifest from "./manifest.ts";
import { attempt, request, signature, typeSettings } from "./schema.ts";

it("lets each role and each person sign a publication once, and a protocol have one request at a time", () => {
	const { foreignKeys, uniqueConstraints, indexes } = getTableConfig(signature);
	expect(foreignKeys.map((key) => key.onDelete)).toEqual(["cascade"]);
	expect(
		foreignKeys.map((key) => getTableConfig(key.reference().foreignTable).name),
	).toEqual(["request"]);
	expect(uniqueConstraints.map(({ name }) => name)).toEqual([
		"signature_role",
		"signature_person",
	]);
	expect(indexes.map(({ config }) => config.name)).toEqual([
		"signature_current",
	]);
	const [current, ...others] = getTableConfig(request).indexes;
	expect(current!.config).toMatchObject({
		name: "request_current",
		unique: true,
	});
	expect(current!.config.where).toBeDefined();
	expect(others.map(({ config }) => config.name)).toEqual([
		"request_protocol",
		"request_type",
	]);
	expect(getTableConfig(typeSettings).schema).toBe("plugin_tingbok_signatures");
});

it("lets each person have one attempt to sign a publication, which ends with it", () => {
	const { foreignKeys, uniqueConstraints } = getTableConfig(attempt);
	expect(foreignKeys.map((key) => key.onDelete)).toEqual(["cascade"]);
	expect(
		foreignKeys.map((key) => getTableConfig(key.reference().foreignTable).name),
	).toEqual(["request"]);
	expect(uniqueConstraints.map(({ name }) => name)).toEqual(["attempt_person"]);
});

it("needs no variable, and refuses an authority that is not PEM when the app starts", () => {
	const { SIGNATURES_CA } = manifest.secrets!;
	const block = (label: string) => `-----BEGIN ${label}-----\nAAAA\n`;
	const pem = block("EC PRIVATE KEY") + block("CERTIFICATE");
	expect(v.parse(SIGNATURES_CA!, pem)).toBe(pem);
	expect(v.parse(SIGNATURES_CA!, undefined)).toBeUndefined();
	const wrong = v.safeParse(SIGNATURES_CA!, block("CERTIFICATE"));
	expect(wrong.issues?.[0].message).toContain("in PEM");
});
