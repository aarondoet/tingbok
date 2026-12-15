<!--
	The REST API documentation (`/docs/api`): each operation of the OpenAPI document, grouped by resource,
	with the permission it needs and the callers it accepts. Server-rendered, so it reads without JavaScript.
-->
<script lang="ts">
	import { Heading, P } from "@tingbok/plugin-sdk/ui";
	import { page } from "$app/state";
	import AppFrame from "#lib/components/AppFrame.svelte";
	import { accessText, endpointLabel, permissionText } from "#lib/api-docs.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageData } from "./$types";
	import type { LayoutData } from "../../$types";

	const { data }: { data: PageData } = $props();
	const layout = $derived(page.data as LayoutData);

	/** An identifier for a group's heading, from its tag. */
	const slug = (tag: string) => tag.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
</script>

<AppFrame
	title={m.api_docs_title()}
	siteName={layout.siteName}
	pathname={page.url.pathname}
	search={page.url.search}
	user={layout.user}
	adminSections={layout.adminSections}
	version={layout.version}
	languages={layout.languages}
	locale={layout.i18n.locale}
>
	<div class="flex flex-col gap-3">
		<Heading level={1}>{m.api_docs_title()}</Heading>
		<P>{m.api_docs_intro()}</P>
		<P>{m.api_docs_version()}</P>
		<P>{m.api_docs_diagnostics()}</P>
		<P>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a raw API document, not a page route -->
			<a class="underline" href="/api/v1/openapi.json">
				{m.api_docs_openapi()}
			</a>
		</P>
		{#if data.groups.length === 0}
			<P>{m.api_docs_empty()}</P>
		{/if}
		{#each data.groups as group (group.tag)}
			<section
				aria-labelledby={`api-${slug(group.tag)}`}
				class="flex flex-col gap-2"
			>
				<h2 id={`api-${slug(group.tag)}`} class="text-lg font-semibold">
					{group.tag}
				</h2>
				<ul class="flex flex-col gap-2">
					{#each group.endpoints as endpoint (endpoint.method + endpoint.path)}
						<li class="rounded border border-fg/20 p-2">
							<p class="font-mono text-sm break-all">
								{endpointLabel(endpoint)}
							</p>
							<P>{endpoint.summary}</P>
							<dl class="text-sm">
								<div class="flex gap-2">
									<dt class="font-medium">{m.api_docs_permission()}</dt>
									<dd>{permissionText(endpoint.permission)}</dd>
								</div>
								<div class="flex gap-2">
									<dt class="font-medium">{m.api_docs_accepts()}</dt>
									<dd>{accessText(endpoint.access)}</dd>
								</div>
							</dl>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
		<section
			aria-labelledby="api-webhook-receivers"
			class="flex flex-col gap-2"
		>
			<h2 id="api-webhook-receivers" class="text-lg font-semibold">
				{m.api_docs_receiver_heading()}
			</h2>
			<P>{m.api_docs_receiver_intro()}</P>
			<ul class="flex list-disc flex-col gap-2 pl-5">
				<li>{m.api_docs_receiver_request()}</li>
				<li>{m.api_docs_receiver_headers()}</li>
				<li>{m.api_docs_receiver_verify()}</li>
				<li>{m.api_docs_receiver_tolerance()}</li>
				<li>{m.api_docs_receiver_answer()}</li>
				<li>{m.api_docs_receiver_retries()}</li>
				<li>{m.api_docs_receiver_duplicates()}</li>
			</ul>
		</section>
	</div>
</AppFrame>
