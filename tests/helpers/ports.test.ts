import { execFile } from "node:child_process";
import { createServer, type Server } from "node:net";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { type PortRange, reservePort } from "./ports.ts";

const listen = (port: number) =>
	new Promise<Server>((done, reject) => {
		const server = createServer().once("error", reject);
		server.listen(port, "127.0.0.1", () => done(server));
	});
const close = (server: Server) =>
	new Promise<void>((done) => server.close(() => done()));

const HELPER = resolve(import.meta.dirname, "ports.ts");
/** Runs code with `reservePort` in another process, and answers what it prints. */
const inOtherProcess = async (code: string) => {
	const source = `import { reservePort } from ${JSON.stringify(HELPER)};\n${code}`;
	const { stdout } = await promisify(execFile)(process.execPath, [
		"--input-type=module",
		"-e",
		source,
	]);
	return stdout;
};

/** The range of the pair that holds `port`, so that a test can ask for exactly that pair. */
const pairOf = (port: number): PortRange => ({ first: port - 1, last: port });

it("gives each caller a port of its own that is free to listen on", async () => {
	const ports = await Promise.all(
		Array.from({ length: 20 }, () => reservePort()),
	);
	expect(new Set(ports).size).toBe(20);
	await close(await listen(ports[0]!));
	// Still reserved after a server used it and stopped.
	await expect(reservePort(pairOf(ports[0]!))).rejects.toThrow("No free port");
});

it("does not give a reserved port to another process, although nothing listens on it yet", async () => {
	const { first, last } = pairOf(await reservePort());
	await expect(
		inOtherProcess(`await reservePort({ first: ${first}, last: ${last} });`),
	).rejects.toThrow(`No free port between ${first} and ${last}`);
});

it("passes over a port that something else uses, and releases its lock", async () => {
	// The pair of a process that has ended: nobody holds it any more.
	const port = Number(
		await inOtherProcess("console.log(await reservePort());"),
	);
	const other = await listen(port);
	await expect(reservePort(pairOf(port))).rejects.toThrow("No free port");
	await close(other);
	await expect(reservePort(pairOf(port))).resolves.toBe(port);
});

it("reports an error other than a port in use", async () => {
	await expect(reservePort({ first: 70_000, last: 70_001 })).rejects.toThrow(
		RangeError,
	);
});
