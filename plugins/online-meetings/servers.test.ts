import { expect, it } from "vitest";
import { bigBlueButtonUrlOf, jitsiUrlOf, URL_MAX } from "./servers.ts";

it("takes the address of a Jitsi server: https and a host", () => {
	expect(jitsiUrlOf(" https://meet.example.org/ ")).toBe(
		"https://meet.example.org",
	);
	expect(jitsiUrlOf("https://meet.example.org:8443")).toBe(
		"https://meet.example.org:8443",
	);
	for (const text of [
		"",
		"meet.example.org",
		"http://meet.example.org",
		"https://meet.example.org/room",
		"https://user:pw@meet.example.org",
		"https://meet.example.org/?a=1",
		"https://meet.example.org/#a",
		`https://${"a".repeat(URL_MAX)}.example.org`,
	]) {
		expect(jitsiUrlOf(text)).toBeUndefined();
	}
});

it("takes the address of a BigBlueButton server as the server prints it", () => {
	for (const text of [
		"https://bbb.example.org/bigbluebutton/",
		"https://bbb.example.org/bigbluebutton",
		"https://bbb.example.org/bigbluebutton/api/",
		"https://bbb.example.org/bigbluebutton/api",
	]) {
		expect(bigBlueButtonUrlOf(text)).toBe(
			"https://bbb.example.org/bigbluebutton",
		);
	}
	expect(bigBlueButtonUrlOf("http://bbb.lan:8080")).toBe("http://bbb.lan:8080");
	for (const text of ["", "ftp://bbb.example.org", "https://a@bbb.lan/"]) {
		expect(bigBlueButtonUrlOf(text)).toBeUndefined();
	}
});
