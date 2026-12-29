import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { request, signature, typeSettings } from "./schema.ts";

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
