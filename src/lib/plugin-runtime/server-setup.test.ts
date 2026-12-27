import { describe, expect, it, vi } from "vitest";
import type {
	PluginId,
	PluginManifest,
	ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createRegistrations,
	type PluginRegistrations,
	type Registrations,
} from "@tingbok/plugin-sdk/runtime/server";
import {
	type ServerPluginsDeps,
	ServerPlugins,
	type SetupEntry,
	setUpServers,
} from "@tingbok/plugin-sdk/runtime";

const alpha = "fixture:alpha" as PluginId;
const beta = "fixture:beta" as PluginId;
const consumer = "fixture:consumer" as PluginId;

function deps(overrides: Partial<ServerPluginsDeps> = {}): ServerPluginsDeps {
	return {
		isActive: (id) => id === alpha || id === beta,
		versionOf: (id) =>
			id === alpha ? "1.4.0" : id === beta ? "2.0.0" : undefined,
		declaredRange: (from, id) =>
			from === consumer && id === alpha ? "^1.0.0" : undefined,
		...overrides,
	};
}

describe("the exports of the running plugins", () => {
	it("gives the exports of an active plugin, and nothing for an inactive or failed one", () => {
		const plugins = new ServerPlugins(deps());
		plugins.setExports(alpha, { hello: "a" });
		plugins.setExports(beta, { hello: "b" });
		expect(plugins.access(consumer).get(alpha)).toEqual({ hello: "a" });
		plugins.fail(beta, "broken");
		expect(plugins.access(consumer).get(beta)).toBeUndefined();
		expect(plugins.isFailed(beta)).toBe(true);
		expect(plugins.failures().get(beta)).toBe("broken");
		expect(
			plugins.access(consumer).get("fixture:absent" as PluginId),
		).toBeUndefined();
	});

	it("keeps no exports for a setup that returned nothing", () => {
		const plugins = new ServerPlugins(deps());
		plugins.setExports(alpha, undefined);
		expect(plugins.access(consumer).get(alpha)).toBeUndefined();
	});

	it("applies the consumer's declared range by default and an explicit range when given", () => {
		const plugins = new ServerPlugins(deps({ versionOf: () => "2.0.0" }));
		plugins.setExports(alpha, { ok: true });
		const access = plugins.access(consumer);
		// The consumer declares ^1.0.0, the installed version is 2.0.0.
		expect(access.get(alpha)).toBeUndefined();
		expect(access.get(alpha, { version: null })).toEqual({ ok: true });
		expect(access.get(alpha, { version: "^2.0.0" })).toEqual({ ok: true });
		expect(access.get(alpha, { version: true })).toEqual({ ok: true });
		expect(access.get(alpha, { version: "*" })).toEqual({ ok: true });
		expect(access.get(alpha, { version: "^1.0.0" })).toBeUndefined();
	});

	it("reports a read of a plugin the consumer does not declare, and not its own exports", () => {
		const undeclared = vi.fn();
		const plugins = new ServerPlugins(deps({ undeclared }));
		plugins.setExports(alpha, { ok: true });
		expect(plugins.access(consumer).get(alpha)).toEqual({ ok: true });
		expect(undeclared).not.toHaveBeenCalled();
		expect(plugins.access(consumer).get(beta)).toBeUndefined();
		expect(undeclared).toHaveBeenCalledWith(consumer, beta);
		expect(undeclared).toHaveBeenCalledTimes(1);
	});

	it("takes the range of no consumer as any version", () => {
		const plugins = new ServerPlugins(deps({ declaredRange: () => undefined }));
		plugins.setExports(alpha, { ok: true });
		expect(plugins.access(consumer).get(alpha)).toEqual({ ok: true });
	});

	it("forgets a plugin's exports and failure on reset, so a fixed setup runs again", () => {
		const plugins = new ServerPlugins(deps());
		plugins.setExports(alpha, { ok: true });
		plugins.fail(beta, "broken");
		plugins.reset(alpha);
		plugins.reset(beta);
		expect(plugins.access(consumer).get(alpha)).toBeUndefined();
		expect(plugins.isFailed(beta)).toBe(false);
		plugins.setExports(beta, { fixed: true });
		expect(plugins.access(consumer).get(beta)).toEqual({ fixed: true });
	});

	it("lets a plugin register with another one that is off, as soon as its exports are there", () => {
		const plugins = new ServerPlugins(deps({ isActive: () => false }));
		const seen: unknown[] = [];
		const access = plugins.access(consumer);
		access.extend(alpha, (exported) => seen.push(exported));
		expect(seen).toEqual([]);
		plugins.setExports(alpha, { first: true });
		expect(seen).toEqual([{ first: true }]);
		expect(access.get(alpha)).toBeUndefined();
		access.extend(alpha, () => seen.push("later"));
		expect(seen).toEqual([{ first: true }, "later"]);

		// A setup that runs again registers anew, and its earlier registrations are forgotten.
		seen.length = 0;
		plugins.reset(alpha);
		plugins.setExports(alpha, { second: true });
		expect(seen).toEqual([{ second: true }, "later"]);
		seen.length = 0;
		plugins.reset(consumer);
		plugins.setExports(alpha, { third: true });
		expect(seen).toEqual([]);
	});

	it("registers nothing with a plugin that is not installed or not in the declared range", () => {
		const undeclared = vi.fn();
		const plugins = new ServerPlugins(
			deps({
				undeclared,
				versionOf: (id) => (id === alpha ? "2.0.0" : undefined),
			}),
		);
		plugins.setExports(alpha, {});
		plugins.setExports(beta, {});
		const register = vi.fn();
		plugins.access(consumer).extend(alpha, register);
		plugins.access(consumer).extend(beta, register);
		expect(register).not.toHaveBeenCalled();
		expect(undeclared).toHaveBeenCalledExactlyOnceWith(consumer, beta);
		plugins.access(beta).extend(alpha, register);
		expect(register).toHaveBeenCalledOnce();
	});

	it("reports a registration that fails late, and lets the others go on", () => {
		const extensionFailed = vi.fn();
		const plugins = new ServerPlugins(deps({ extensionFailed }));
		const register = vi.fn();
		plugins.access(consumer).extend(alpha, () => {
			throw new Error("bad id");
		});
		plugins.access(beta).extend(alpha, register);
		plugins.setExports(alpha, {});
		expect(register).toHaveBeenCalledOnce();
		expect(extensionFailed).toHaveBeenCalledExactlyOnceWith(
			consumer,
			alpha,
			new Error("bad id"),
		);
		const silent = new ServerPlugins(deps());
		silent.access(consumer).extend(alpha, () => {
			throw new Error("bad id");
		});
		expect(() => silent.setExports(alpha, {})).not.toThrow();
	});

	it("reports the version and whether it satisfies a range, only while the plugin runs", () => {
		const plugins = new ServerPlugins(deps());
		const access = plugins.access(consumer);
		expect(access.version(alpha)).toBe("1.4.0");
		expect(access.version("fixture:absent" as PluginId)).toBeUndefined();
		expect(access.satisfies(alpha, "^1.0.0")).toBe(true);
		expect(access.satisfies(alpha, "^2.0.0")).toBe(false);
		expect(access.satisfies("fixture:absent" as PluginId, "^1.0.0")).toBe(
			false,
		);
		plugins.fail(alpha, "broken");
		expect(access.version(alpha)).toBeUndefined();
	});
});

describe("the setup of the bundled servers", () => {
	const manifest = {} as PluginManifest;

	function setup(
		entries: SetupEntry[],
		context = (entry: SetupEntry, registered: PluginRegistrations) =>
			({
				id: entry.id,
				actions: registered.actions,
			}) as unknown as ServerContext,
	) {
		const registrations: Registrations = createRegistrations({
			isActive: () => true,
			recordEvent: async () => undefined,
			signalLive: async () => undefined,
			subscribeEvent: () => undefined,
			asSystem: (fn) => fn(),
			enqueue: vi.fn() as never,
			cancelQueued: vi.fn(async () => 0),
		});
		const plugins = new ServerPlugins(deps());
		const log = { error: vi.fn() };
		const contexts = vi.fn(context);
		return {
			registrations,
			plugins,
			log,
			run: () =>
				setUpServers({
					entries,
					registrations,
					plugins,
					context: contexts,
					log,
				}),
			contexts,
		};
	}

	it("runs each setup once with its context, and keeps what it returns", async () => {
		const first = vi.fn((ctx: ServerContext) => {
			ctx.actions.define("ping", {
				input: {} as never,
				permission: "core:plugin.manage",
				handler: () => ({ pong: true }),
			} as never);
			return { answer: 42 };
		});
		const s = setup([
			{
				id: alpha,
				version: "1.4.0",
				manifest,
				entry: { actions: { ping: {} as never }, setup: first },
			},
			{
				id: beta,
				version: "2.0.0",
				manifest,
				entry: { actions: {}, setup: () => undefined },
			},
		]);
		await s.run();
		expect(first).toHaveBeenCalledOnce();
		expect(s.contexts).toHaveBeenCalledTimes(2);
		expect(s.plugins.access(consumer).get(alpha)).toEqual({ answer: 42 });
		expect(s.registrations.action(alpha, "ping")).toBeDefined();
		expect(s.plugins.isFailed(alpha)).toBe(false);
		expect(s.log.error).not.toHaveBeenCalled();
	});

	it("gives a plugin whose setup throws no exports, and logs it, while the others go on", async () => {
		const s = setup([
			{
				id: alpha,
				version: "1.4.0",
				manifest,
				entry: {
					actions: {},
					setup: () => {
						throw new Error("cannot start");
					},
				},
			},
			{
				id: beta,
				version: "2.0.0",
				manifest,
				entry: { actions: {}, setup: () => ({ still: "here" }) },
			},
		]);
		await s.run();
		expect(s.plugins.isFailed(alpha)).toBe(true);
		expect(s.plugins.failures().get(alpha)).toBe("cannot start");
		expect(s.plugins.access(consumer).get(beta)).toEqual({ still: "here" });
		expect(s.log.error).toHaveBeenCalledWith(
			expect.objectContaining({ plugin: alpha }),
			expect.any(String),
		);
	});

	it("fails a plugin that leaves a declared action undefined", async () => {
		const s = setup([
			{
				id: alpha,
				version: "1.4.0",
				manifest,
				entry: { actions: { missing: {} as never }, setup: () => undefined },
			},
		]);
		await s.run();
		expect(s.plugins.failures().get(alpha)).toBe(
			"The declared actions were not defined: missing",
		);
	});

	it("names a failure that is not an error object", async () => {
		const s = setup([
			{
				id: alpha,
				version: "1.4.0",
				manifest,
				entry: {
					actions: {},
					setup: () => {
						throw "plain text";
					},
				},
			},
		]);
		await s.run();
		expect(s.plugins.failures().get(alpha)).toBe("plain text");
	});
});
