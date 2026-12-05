import { createServer } from "node:http";
import { registeredLifecycle } from "./lifecycle.ts";
import { registeredUpgradeHandler } from "./upgrade.ts";

// adapter-node reads its origin from ORIGIN when handler.js loads; the app's origin is PUBLIC_URL.
// A malformed PUBLIC_URL is left to the app's configuration check, which reports it readably.
const publicUrl = URL.parse(process.env.PUBLIC_URL?.trim() ?? "");
if (publicUrl && /^https?:$/.test(publicUrl.protocol)) {
	process.env.ORIGIN = publicUrl.origin;
}

// Loading the handler runs the app's init(): configuration check, job workers and registrations.
const { handler } = await import("../build/handler.js");
const upgrade = registeredUpgradeHandler();
const lifecycle = registeredLifecycle();

const server = createServer((req, res) => {
	handler(req, res, () => {
		res.statusCode = 404;
		res.end();
	});
});

server.on("upgrade", (req, socket, head) => {
	if (!upgrade?.(req, socket, head)) socket.destroy();
});

// SIGTERM (and SIGINT) drains the instance: no new connections, then the app's shutdown (jobs
// finish or time out, the database pool closes). A second signal, or a drain that takes too long,
// exits at once; the deadline does not keep the process alive by itself.
const DRAIN_DEADLINE_MS = 60_000;
let draining = false;
function drain(): void {
	if (draining) process.exit(1);
	draining = true;
	setTimeout(() => process.exit(1), DRAIN_DEADLINE_MS).unref();
	if (server.listening) server.close();
	const shutdown = lifecycle?.shutdown ?? (async () => {});
	shutdown().then(
		() => process.exit(0),
		() => process.exit(1),
	);
}
process.on("SIGTERM", drain);
process.on("SIGINT", drain);

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
if (lifecycle?.listen !== false) server.listen(port, host);
