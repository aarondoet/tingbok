import { Temporal } from "@tingbok/plugin-sdk/time";
import { startFakeBigBlueButton } from "@tingbok/plugin-sdk/testing";
import { jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { type TypeSettings, typeSettings } from "./manifest.ts";
import { providerOf } from "./providers.ts";

const http = { fetch: (url: string | URL) => fetch(url) };
const none = { fetch: () => Promise.reject(new Error("no request expected")) };
const settings = (values: Partial<TypeSettings>) =>
	v.parse(typeSettings, values);

const room = {
	id: "tingbok-0123",
	name: "Board & co 2026-12-24",
	leaveUrl: "https://t.example.org/protocols/b",
	failedUrl: "https://t.example.org/x/tingbok/online-meetings/join?failed=1",
	protocolId: "p1",
	typeId: "t1",
};
const ada = {
	id: "person-1",
	name: "Ada Lovelace",
	moderator: true,
	userId: "u1",
};
const times = {
	now: Temporal.Instant.from("2026-12-24T17:00:00Z"),
	opens: Temporal.Instant.from("2026-12-24T16:45:00Z"),
	closes: Temporal.Instant.from("2026-12-25T17:00:00Z"),
};
const instant = (seconds: number) =>
	Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toString();

describe("the provider of a meeting type", () => {
	it("is there only when its settings are complete", () => {
		const jitsi = { provider: "jitsi", jitsiUrl: "https://j.example" } as const;
		const bbb = {
			provider: "bigbluebutton",
			bbbUrl: "https://b.example",
		} as const;
		for (const values of [
			{},
			{ ...jitsi, provider: "none" as const },
			{ provider: "jitsi" as const },
			{ ...jitsi, jitsiAppId: "app" },
			bbb,
			{ provider: "bigbluebutton" as const, bbbSecret: "s" },
			// A service of another plugin, whatever is still stored for a server.
			{ ...jitsi, provider: "example:talk/rooms" },
		]) {
			expect(providerOf(settings(values), none)).toBeUndefined();
		}
		for (const values of [
			jitsi,
			{ ...jitsi, jitsiAppId: "app", jitsiSecret: "s" },
			{ ...bbb, bbbSecret: "s" },
		]) {
			expect(providerOf(settings(values), none)).toBeDefined();
		}
	});
});

describe("Jitsi", () => {
	const SECRET = "a secret of the server";
	const jitsi = (tokens = {}) =>
		providerOf(
			settings({
				provider: "jitsi",
				jitsiUrl: "https://meet.example.org",
				...tokens,
			}),
			none,
		)!;
	const withTokens = () => jitsi({ jitsiAppId: "app", jitsiSecret: SECRET });
	const claimsOf = async (url: string) =>
		(
			await jwtVerify(
				new URL(url).searchParams.get("jwt")!,
				new TextEncoder().encode(SECRET),
				{
					algorithms: ["HS256"],
					issuer: "app",
					audience: "app",
					// The times are checked below, against a fixed clock.
					clockTolerance: "100 years",
				},
			)
		).payload;

	it("opens its rooms by itself, and learns nothing about a person without tokens", async () => {
		expect(jitsi().open).toBeUndefined();
		const url = await jitsi().joinUrl(room, ada, times);
		expect(url).toBe(
			"https://meet.example.org/tingbok-0123#config.subject=%22Board%20%26%20co%202026-12-24%22",
		);
	});

	it("gets a token for the one room, with the name and the rights of the person", async () => {
		const url = await withTokens().joinUrl(room, ada, times);
		expect(new URL(url).pathname).toBe("/tingbok-0123");
		const { exp, nbf, ...claims } = await claimsOf(url);
		expect(claims).toEqual({
			iss: "app",
			aud: "app",
			sub: "*",
			room: "tingbok-0123",
			context: {
				user: {
					id: "person-1",
					name: "Ada Lovelace",
					moderator: "true",
					affiliation: "owner",
				},
			},
		});
		expect(instant(nbf!)).toBe("2026-12-24T16:59:00Z");
		expect(instant(exp!)).toBe("2026-12-24T21:00:00Z");
		expect(url).not.toContain(SECRET);
	});

	it("makes nobody else a moderator, and no token outlives the meeting", async () => {
		const closes = times.now.add({ minutes: 30 });
		const claims = await claimsOf(
			await withTokens().joinUrl(
				room,
				{ ...ada, moderator: false },
				{ now: times.now, closes },
			),
		);
		expect(claims["context"]).toMatchObject({
			user: { moderator: "false", affiliation: "member" },
		});
		expect(instant(claims.exp!)).toBe("2026-12-24T17:30:00Z");
	});
});

describe("BigBlueButton", () => {
	const SECRET = "bbb-secret";
	const start = async (secret = SECRET) => {
		const server = await startFakeBigBlueButton({ secret: SECRET });
		const provider = providerOf(
			settings({
				provider: "bigbluebutton",
				bbbUrl: server.url,
				bbbSecret: secret,
			}),
			http,
		)!;
		return { server, provider };
	};

	it("opens a room without recording, and again without harm", async () => {
		const { server, provider } = await start();
		await provider.open!(room);
		await provider.open!(room);
		expect([...server.rooms.values()]).toEqual([
			{
				meetingID: "tingbok-0123",
				name: "Board & co 2026-12-24",
				logoutURL: room.leaveUrl,
				record: "false",
				autoStartRecording: "false",
				allowStartStopRecording: "false",
			},
		]);
		expect(server.calls.every((call) => call.authentic)).toBe(true);
		await server.close();
	});

	it("gives each person a signed link with their role", async () => {
		const { server, provider } = await start();
		await provider.open!(room);
		const roles = [];
		for (const moderator of [true, false]) {
			const url = await provider.joinUrl(room, { ...ada, moderator }, times);
			expect(url).not.toContain(SECRET);
			await expect((await fetch(url)).text()).resolves.toContain("SUCCESS");
			roles.push(server.calls.at(-1)!.params);
		}
		const params = {
			meetingID: "tingbok-0123",
			fullName: "Ada Lovelace",
			userID: "person-1",
			redirect: "true",
			errorRedirectUrl: room.failedUrl,
		};
		expect(roles).toEqual([
			{ ...params, role: "MODERATOR" },
			{ ...params, role: "VIEWER" },
		]);
		await server.close();
	});

	it("says why the server did not open a room, without the secret or the call", async () => {
		const { server, provider } = await start("wrong-secret");
		await expect(provider.open!(room)).rejects.toThrow(
			/^BigBlueButton did not open the room: HTTP 200, checksumError$/,
		);
		server.mode = "garbage";
		await expect(provider.open!(room)).rejects.toThrow(
			/^BigBlueButton did not open the room: HTTP 200, no reason given$/,
		);
		await server.close();
	});
});
