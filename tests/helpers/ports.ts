import { randomInt } from "node:crypto";
import { createServer, type Server } from "node:net";

/*
 * Ports for servers that a test starts in another process. A port that is looked up, released and handed over can
 * be taken before the process listens on it, by another test file that does the same. So ports come in pairs: this
 * process listens on the even one for as long as it lives, and that reserves the odd one after it.
 */

/** Below the ports that Linux, macOS and Windows give out by themselves (to `listen(0)` and outgoing connections). */
const RANGE: PortRange = { first: 20_000, last: 31_999 };
const ATTEMPTS = 200;

export type PortRange = {
	/** Even: the first port of the first pair. */
	first: number;
	/** Odd: the second port of the last pair. */
	last: number;
};

/** The open servers of the reserved pairs, kept until the process ends. */
const reserved: Server[] = [];

/** Listens on a loopback port, or answers `undefined` when it is in use. */
function listenOn(port: number): Promise<Server | undefined> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", (error: NodeJS.ErrnoException) => {
			if (error.code === "EADDRINUSE") resolve(undefined);
			else reject(error);
		});
		server.listen(port, "127.0.0.1", () => resolve(server));
	});
}

function close(server: Server): Promise<void> {
	return new Promise((resolve) => {
		server.close(() => resolve());
	});
}

/**
 * A free TCP port on the loopback interface that no other caller gets, in this process or another one, until this
 * process ends. A server that is stopped can therefore start again on its port.
 */
export async function reservePort(range: PortRange = RANGE): Promise<number> {
	const pairs = (range.last - range.first + 1) / 2;
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		const port = range.first + 2 * randomInt(pairs) + 1;
		const lock = await listenOn(port - 1);
		if (lock === undefined) continue;
		// Something outside the tests may use the port.
		const probe = await listenOn(port);
		if (probe === undefined) {
			await close(lock);
			continue;
		}
		await close(probe);
		lock.unref();
		reserved.push(lock);
		return port;
	}
	throw new Error(`No free port between ${range.first} and ${range.last}`);
}
