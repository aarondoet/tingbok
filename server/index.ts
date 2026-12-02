import { createServer } from "node:http";
import { handler } from "../build/handler.js";
import { registeredUpgradeHandler } from "./upgrade.ts";

// Importing the handler ran the app's init(), which registered the upgrade handler.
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
