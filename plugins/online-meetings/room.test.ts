import { Temporal } from "@tingbok/plugin-sdk/time";
import { expect, it } from "vitest";
import { joinLink, joinPage, signInPage } from "./paths.ts";
import { personIdOf, roomIdOf, roomNameOf } from "./room.ts";

it("derives a room and a person from the key, always the same and different for each", () => {
	const room = roomIdOf("key", "p1");
	expect(room).toMatch(/^tingbok-[0-9a-f]{32}$/);
	expect(roomIdOf("key", "p1")).toBe(room);
	expect(roomIdOf("key", "p2")).not.toBe(room);
	expect(roomIdOf("other key", "p1")).not.toBe(room);
	expect(personIdOf("key", "u1")).toMatch(/^[0-9a-f]{32}$/);
	// An account and a protocol with the same ID have nothing in common.
	expect(room).not.toContain(personIdOf("key", "p1"));
});

it("names a room after the meeting type and the day, in the 64 characters BigBlueButton takes", () => {
	const day = Temporal.PlainDate.from("2026-12-24");
	expect(roomNameOf("Board", day)).toBe("Board 2026-12-24");
	expect(
		roomNameOf("Board", Temporal.PlainDateTime.from("2026-12-24T18:00")),
	).toBe("Board 2026-12-24");
	const long = roomNameOf("x".repeat(100), day);
	expect(long).toHaveLength(64);
	expect(long).toMatch(/x 2026-12-24$/);
});

it("writes the addresses of the join page, of the link into the room and of the sign-in page", () => {
	expect(joinPage("a b")).toBe("/x/tingbok/online-meetings/join?protocol=a+b");
	expect(joinPage("p", true)).toBe(
		"/x/tingbok/online-meetings/join?protocol=p&failed=1",
	);
	expect(joinLink("a/b")).toBe(
		"/api/v1/plugins/tingbok/online-meetings/join/a%2Fb",
	);
	expect(new URL(signInPage("p"), "https://t.example").search).toBe(
		`?redirect=${encodeURIComponent(joinPage("p"))}`,
	);
});
