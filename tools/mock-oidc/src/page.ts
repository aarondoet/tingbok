/**
 * The mock's HTML pages: an accessible login page and a plain message page. They are deliberately
 * minimal and unstyled apart from a few lines of CSS. All text is escaped.
 */
import type { MockUser } from "./server.ts";

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

const STYLE = `
	body { font: 15px/1.4 system-ui, sans-serif; margin: 0; color: #111; background: #fff; }
	header { background: #7c2d12; color: #fff; padding: 0.5rem 1rem; font-weight: 600; }
	main { max-width: 36rem; margin: 1rem auto; padding: 0 1rem; }
	ul { list-style: none; padding: 0; }
	li { margin: 0.25rem 0; }
	button { font: inherit; padding: 0.35rem 0.75rem; cursor: pointer; }
	label { display: block; margin-top: 0.5rem; }
	input, textarea { font: inherit; width: 100%; box-sizing: border-box; padding: 0.3rem; }
	.groups { color: #444; }
	.error { color: #991b1b; font-weight: 600; }
	:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
`;

function document(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} · Mock identity provider</title>
<style>${STYLE}</style>
</head>
<body>
<header>Mock identity provider, development only</header>
<main>
${body}
</main>
</body>
</html>`;
}

export function messagePage(title: string, message: string): string {
	return document(
		title,
		`<h1>${escapeHtml(title)}</h1>\n<p>${escapeHtml(message)}</p>`,
	);
}

export function loginPage(
	users: MockUser[],
	request: URLSearchParams,
	selectedId?: string,
	error?: string,
): string {
	const hidden = `<input type="hidden" name="request" value="${escapeHtml(request.toString())}">`;
	const items = users
		.map((user) => {
			const groups = user.groups?.length ? user.groups.join(", ") : "no groups";
			const autofocus = user.id === selectedId ? " autofocus" : "";
			return `<li><button type="submit" name="user" value="${escapeHtml(user.id)}"${autofocus}>${escapeHtml(user.name)}</button> <span class="groups">${escapeHtml(user.email)} · ${escapeHtml(groups)}</span></li>`;
		})
		.join("\n");
	const errorBlock = error
		? `<p class="error" role="alert" id="form-error">${escapeHtml(error)}</p>`
		: "";
	return document(
		"Sign in",
		`<h1>Sign in</h1>
<p>Choose a user, or sign in as anyone with any claims. There are no passwords.</p>
<form method="post" action="authorize" aria-labelledby="seeded-heading">
${hidden}
<h2 id="seeded-heading">Seeded users</h2>
<ul>
${items}
</ul>
</form>
<form method="post" action="authorize" aria-labelledby="custom-heading">
${hidden}
<h2 id="custom-heading">Another user</h2>
${errorBlock}
<label for="name">Name</label>
<input id="name" name="name" autocomplete="name" required>
<label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="email" required>
<label for="groups">Groups (comma-separated)</label>
<input id="groups" name="groups">
<label for="claims">Extra claims (JSON object)</label>
<textarea id="claims" name="claims" rows="3"${error ? ' aria-describedby="form-error"' : ""}></textarea>
<p><button type="submit">Sign in</button></p>
</form>`,
	);
}
