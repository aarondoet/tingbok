import { createServer } from "node:http";
import { registeredUpgradeHandler } from "./upgrade.ts";

// adapter-node reads its origin from ORIGIN when handler.js loads; the app's origin is PUBLIC_URL.
// A malformed PUBLIC_URL is left to the app's configuration check, which reports it readably.
const publicUrl = URL.parse(process.env.PUBLIC_URL?.trim() ?? "");
if (publicUrl && /^https?:$/.test(publicUrl.protocol)) {
	process.env.ORIGIN = publicUrl.origin;
}

// Loading the handler runs the app's init(): configuration check and upgrade-handler registration.
const { handler } = await import("../build/handler.js");
const upgrade = registeredUpgradeHandler();

const server = createServer((req, res) => {
	handler(req, res, () => {
		res.statusCode = 404;
		res.end();
	});
});

server.on("upgrade", (req, socket, head) => {
	if (!upgrade?.(req, socket, head)) socket.destroy();
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
server.listen(port, host);
