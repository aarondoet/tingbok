/**
 * Runs the visual tests (Playwright project `visual`: screenshots of the component gallery) with
 * the browser of CI's Playwright image, so local screenshots match the committed baselines: the
 * app uses system fonts, which differ between machines. The app and the test runner stay on this
 * machine; only the browser runs in the container (`playwright run-server`), which reaches the app
 * through the host network (Docker on Linux; Docker Desktop needs host networking switched on).
 *
 * Needs a build with test routes (`npm run test:visual` builds first). Extra arguments go to
 * `playwright test`, e.g. `npm run test:visual -- --update-snapshots` to refresh the baselines.
 * Usage: node scripts/test-visual.ts [playwright arguments...]
 */
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { userInfo } from "node:os";
import { resolve } from "node:path";

/** The Playwright image CI's e2e job runs in (`.github/workflows/ci.yml`). */
export function ciImage(workflow: string): string {
	const image = /image: (mcr\.microsoft\.com\/playwright:\S+)/.exec(
		workflow,
	)?.[1];
	if (!image) throw new Error("No Playwright image in the CI workflow.");
	return image;
}

/** The `docker run` arguments that start the browser server of `image` on `port`. */
export function dockerArgs(
	image: string,
	name: string,
	port: number,
	nodeModules: string,
	user: string,
): string[] {
	return [
		"run",
		"--detach",
		"--rm",
		"--init",
		"--ipc=host",
		"--network=host",
		`--name=${name}`,
		`--user=${user}`,
		`--volume=${nodeModules}:/visual/node_modules:ro`,
		"--workdir=/visual",
		image,
		"node",
		"node_modules/playwright/cli.js",
		"run-server",
		`--port=${port}`,
		"--host=127.0.0.1",
	];
}

const canConnect = (port: number) =>
	new Promise<boolean>((done) => {
		const socket = connect(port, "127.0.0.1");
		socket.once("connect", () => {
			socket.end();
			done(true);
		});
		socket.once("error", () => done(false));
	});

async function waitForPort(port: number, seconds: number): Promise<void> {
	for (let i = 0; i < seconds * 4; i++) {
		if (await canConnect(port)) return;
		await new Promise((wake) => setTimeout(wake, 250));
	}
	throw new Error(`The browser server did not start on port ${port}.`);
}

if (import.meta.main) {
	const port = 3901;
	const image = ciImage(readFileSync(".github/workflows/ci.yml", "utf8"));
	const name = `tingbok-visual-${process.pid}`;
	const { uid, gid } = userInfo();
	execFileSync(
		"docker",
		dockerArgs(image, name, port, resolve("node_modules"), `${uid}:${gid}`),
		{ stdio: ["ignore", "ignore", "inherit"] },
	);
	const stop = () => {
		try {
			execFileSync("docker", ["stop", name], { stdio: "ignore" });
		} catch {
			// Already gone.
		}
	};
	let code: number;
	try {
		await waitForPort(port, 60);
		const runner = spawn(
			"npx",
			["playwright", "test", "--project=visual", ...process.argv.slice(2)],
			{
				stdio: "inherit",
				env: {
					...process.env,
					TINGBOK_VISUAL: "1",
					TINGBOK_VISUAL_BROWSER: `ws://127.0.0.1:${port}/`,
				},
			},
		);
		process.on("SIGINT", () => runner.kill("SIGINT"));
		code = await new Promise<number>((done) =>
			runner.on("exit", (status) => done(status ?? 1)),
		);
	} finally {
		stop();
	}
	process.exit(code);
}
