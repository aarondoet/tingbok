import {
	ActionAbort,
	createProviders,
	defineServer,
	exportsFor,
	type PermissionId,
	type PluginDb,
	type PluginId,
	requireSystem,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, inArray, isNull, sql } from "drizzle-orm";
import * as v from "valibot";
import {
	declared,
	type FiltersDto,
	queryParams,
	type QueryParams,
	type ResultsDto,
	resultsView,
} from "./actions.ts";
import {
	extractorOf,
	extractText,
	plannedTexts,
	storedTexts,
	storeText,
} from "./extraction.ts";
import {
	applyProtocol,
	ATTACHMENT_KIND,
	attachmentSource,
	loadProtocol,
	PLUGIN_ID,
	PROTOCOL_KIND,
	removeProtocol,
} from "./indexing.ts";
import { m } from "./i18n.gen.js";
import {
	checkFacets,
	checkSourceKey,
	deleteEntries,
	endKindSync,
	entrySchema,
	type EntryRow,
	ownedKind,
	parseInput,
	registerKind,
	rowOf,
	SearchInputError,
	type StoredFacet,
	writeEntry,
} from "./entries.ts";
import type { SearchLanguage } from "./language.ts";
import manifest, { globalSettings, typeSettings } from "./manifest.ts";
import { listOf } from "./page.ts";
import {
	type FacetFilter,
	PAGE_SIZE,
	MAX_PAGES,
	type QueryInput,
	type Reader,
	runQuery,
} from "./query.ts";
import {
	attachmentText,
	searchEntry,
	searchRebuild,
	searchSourceKind,
} from "./schema.ts";
import { textOf } from "./text.ts";
import type {
	SearchExports,
	SearchQuery,
	SearchResult,
	SearchSourceKind,
	TextExtractor,
} from "./types.ts";

/** The permission that searches, and the one that manages the index. */
const PERMISSION_USE = "builtin:search.use";
const PERMISSION_MANAGE = "builtin:search.manage";

/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";

/** The kinds of the core content, which the search plugin registers itself. */
const OWN_KINDS: SearchSourceKind[] = [
	{
		id: PROTOCOL_KIND,
		label: m.kind_protocol,
		icon: "file-text",
		facets: [
			{
				key: "status",
				label: m.facet_status,
				type: "enum",
				options: [
					{ value: "planned", label: m.status_planned },
					{ value: "in-progress", label: m.status_in_progress },
					{ value: "draft", label: m.status_draft },
					{ value: "published", label: m.status_published },
				],
			},
		],
	},
	{ id: ATTACHMENT_KIND, label: m.kind_attachment, icon: "paperclip" },
];

/** A kind as the index knows it. */
interface KnownKind {
	id: string;
	pluginId: string;
	label: string;
	icon: string;
	facets: StoredFacet[];
}

/** What a search looks for, whether the page, the API or a plugin asks. */
type Wanted = Omit<QueryInput, "facets"> & { facets: FacetFilter[] };

/** The facets of a query, which has them only when it selects exactly one kind. */
const facetsOfKind = (
	kinds: readonly KnownKind[],
	selected: readonly string[],
): StoredFacet[] =>
	(selected.length === 1
		? kinds.find((kind) => kind.id === selected[0])?.facets
		: undefined) ?? [];

/** The facet filters of a page's or a request's parameters, as the selected kind declares them. */
function facetsOf(
	params: QueryParams,
	declaredFacets: readonly StoredFacet[],
): FacetFilter[] {
	const text = (name: string): string => {
		const value = params[`facet.${name}`];
		return typeof value === "string" ? value : "";
	};
	return declaredFacets.flatMap((facet) => {
		const raw = text(facet.key);
		let values = listOf(raw);
		if (facet.type === "date") {
			// A date range keeps its two bounds in place, so an open end stays an empty value.
			const [from = "", to = ""] = raw.split(",").map((part) => part.trim());
			values = [
				from || text(`${facet.key}.from`),
				to || text(`${facet.key}.to`),
			];
		} else if (facet.type === "handle") {
			// People write handles as they do in a text: `@anna`.
			values = values.map((value) => value.replace(/^@/, "").toLowerCase());
		} else if (facet.type === "enum") {
			// Kinds share the names of their facets: a form without JavaScript still sends the choices of the last kind.
			const known = new Set(facet.options?.map((option) => option.value));
			values = values.filter((value) => known.has(value));
		}
		return values.every((value) => value === "")
			? []
			: [{ key: facet.key, type: facet.type, values }];
	});
}

/** What a page's or a request's parameters ask for. */
function wantedOf(params: QueryParams, kinds: readonly KnownKind[]): Wanted {
	const selected = listOf(params.kind);
	return {
		q: params.q.trim(),
		kinds: selected,
		typeIds: listOf(params.type),
		from: params.from,
		to: params.to,
		facets: facetsOf(params, facetsOfKind(kinds, selected)),
		page: Number(params.page),
	};
}

/** What another plugin asks for; a facet its kind does not have is a mistake it should hear of. */
function wantedByPlugin(
	query: SearchQuery,
	kinds: readonly KnownKind[],
): Wanted {
	const selected = query.kinds ?? [];
	const known = facetsOfKind(kinds, selected);
	return {
		q: (query.text ?? "").trim().slice(0, 200),
		kinds: selected,
		typeIds: query.typeIds ?? [],
		...(query.from === undefined ? {} : { from: query.from.toString() }),
		...(query.to === undefined ? {} : { to: query.to.toString() }),
		facets: Object.entries(query.facets ?? {}).flatMap(([key, values]) => {
			const facet = known.find((candidate) => candidate.key === key);
			if (facet === undefined) {
				throw new SearchInputError(
					`facet ${key} needs exactly one kind that declares it`,
				);
			}
			return values.every((value) => value === "")
				? []
				: [{ key, type: facet.type, values }];
		}),
		page: query.page ?? 1,
	};
}

export default defineServer({
	manifest,
	actions: declared,
	// The search page reads its data from these actions, so it works without JavaScript.
	pages: { "/": { load: "query", initial: "filters" } },
	setup: (ctx) => {
		const now = () => Temporal.Now.instant().toString();

		const globalValues = async () =>
			v.parse(globalSettings, await ctx.settings.global.get());

		/** The text-search language of a meeting type, or the instance default when it has none. */
		const languageOf = async (typeId?: string): Promise<SearchLanguage> => {
			const global = await globalValues();
			if (typeId === undefined) return global.defaultLanguage;
			const own = v.parse(typeSettings, await ctx.settings.type(typeId).get());
			return own.language ?? global.defaultLanguage;
		};

		/** The core kinds, written in the transaction of each write that needs them (an idempotent upsert). */
		const ensureOwnKinds = async (tx: PluginDb) => {
			for (const kind of OWN_KINDS) {
				await registerKind(tx, PLUGIN_ID, kind, now());
			}
		};

		/** The kinds the index knows, with their facets. */
		const kindsOf = async (db: PluginDb): Promise<KnownKind[]> =>
			(
				await db
					.select({
						id: searchSourceKind.id,
						pluginId: searchSourceKind.pluginId,
						label: searchSourceKind.label,
						icon: searchSourceKind.icon,
						facets: searchSourceKind.facets,
					})
					.from(searchSourceKind)
					.orderBy(searchSourceKind.id)
			).map((kind) => ({ ...kind, facets: kind.facets as StoredFacet[] }));

		/** Which entries a reader may find, from the policy: the types it reads, and whether it is anonymous. */
		const readerOf = async (db: PluginDb): Promise<Reader> => {
			const [publicTypes, internalTypes, plugins] = await Promise.all([
				ctx.types.readable({ level: "public" }),
				ctx.types.readable(),
				db
					.selectDistinct({ pluginId: searchSourceKind.pluginId })
					.from(searchSourceKind),
			]);
			const enabled = plugins
				.map((row) => row.pluginId)
				.filter((id) => ctx.plugins.version(id as PluginId) !== undefined);
			return {
				anonymous: ctx.actor().kind === "anonymous",
				readTypeIds: publicTypes.map((type) => type.id),
				internalTypeIds: internalTypes.map((type) => type.id),
				enabledPluginIds: enabled,
			};
		};

		/** One page of results for whoever the code acts for, with the links that reader gets; labels are message keys. */
		const resultsFor = async (
			db: PluginDb,
			wanted: Wanted,
			kinds: readonly KnownKind[],
		) => {
			const reader = await readerOf(db);
			const filtered =
				wanted.kinds.length > 0 ||
				wanted.typeIds.length > 0 ||
				(wanted.from ?? "") !== "" ||
				(wanted.to ?? "") !== "" ||
				wanted.facets.length > 0;
			if (wanted.q === "" && !filtered) {
				throw new ActionAbort(m.error_query_empty);
			}
			const page = Math.min(Math.max(wanted.page, 1), MAX_PAGES);
			const found = await runQuery(db, reader, { ...wanted, page });
			const links = new Map<string, boolean>();
			for (const row of found.rows) {
				const permission = row.linkPermission;
				if (permission !== null && !links.has(permission)) {
					links.set(
						permission,
						await ctx.permissions.allows({
							permission: permission as PermissionId,
						}),
					);
				}
			}
			const iconOf = new Map(kinds.map((kind) => [kind.id, kind]));
			const results = found.rows.map((row): SearchResult => {
				const kind = iconOf.get(row.kind);
				const linkable =
					row.linkPermission !== null && links.get(row.linkPermission) === true;
				return {
					id: row.id,
					sourceKey: row.sourceKey,
					kind: row.kind,
					kindLabel: kind?.label ?? row.kind,
					kindIcon: kind?.icon ?? "",
					access: row.access === "internal" ? "internal" : "public",
					title: row.title,
					...(linkable ? { url: row.url } : {}),
					...(row.date === null ? {} : { date: row.date }),
					facets: row.facets,
					badges: row.badges,
					snippet: row.snippet,
				};
			});
			return {
				results,
				total: found.total,
				page,
				pages: Math.max(1, Math.ceil(found.total / PAGE_SIZE)),
				counts: found.counts,
			};
		};

		/**
		 * What the filters offer whoever the code acts for: the kinds of the enabled plugins, and none for a visitor,
		 * who finds only protocols.
		 */
		const filtersOf = async (
			kinds: readonly KnownKind[],
		): Promise<FiltersDto> => ({
			kinds: kinds
				.filter(
					(kind) =>
						ctx.actor().kind !== "anonymous" &&
						ctx.plugins.version(kind.pluginId as PluginId) !== undefined,
				)
				.map((kind) => ({
					id: kind.id,
					label: textOf(kind.label),
					icon: kind.icon,
					facets: kind.facets.map((facet) => ({
						key: facet.key,
						label: textOf(facet.label),
						type: facet.type,
						options: (facet.options ?? []).map(({ value, label }) => ({
							value,
							label: textOf(label),
						})),
					})),
				})),
			types: (await ctx.types.readable({ level: "public" })).map(
				({ id, name }) => ({ id, name }),
			),
		});

		/** The answer for the page and the API: the results and what the filters offer. */
		const answer = async (
			db: PluginDb,
			params: QueryParams,
		): Promise<ResultsDto> => {
			const kinds = await kindsOf(db);
			const { results, ...page } = await resultsFor(
				db,
				wantedOf(params, kinds),
				kinds,
			);
			return {
				rows: results.map((row) => ({
					...row,
					kindLabel: textOf(row.kindLabel),
					badges: row.badges.map(({ label, icon }) => ({
						label: textOf(label),
						icon,
					})),
				})),
				...page,
				...(await filtersOf(kinds)),
			};
		};

		/** Refuses a visitor while anonymous search is off; answers the settings. */
		const requireOffered = async (actor: { kind: string }) => {
			const settings = await globalValues();
			if (actor.kind === "anonymous" && !settings.anonymousSearch) {
				throw new ActionAbort(m.error_search_anonymous_off);
			}
			return settings;
		};

		/**
		 * One search of a caller, counted per minute in the database across the instances: a signed-in user's
		 * searches by user, and the searches of anonymous visitors by the address they came from (one shared
		 * counter when the address is unknown). Anonymous search is allowed only while its setting is on.
		 */
		const consume = async (
			actor: { kind: string; id?: string },
			clientAddress?: string,
		) => {
			const settings = await requireOffered(actor);
			const anonymous = actor.kind === "anonymous";
			const decision = await ctx.rateLimit.consume({
				key: anonymous
					? `anonymous:${clientAddress ?? "unknown"}`
					: `user:${actor.id ?? "unknown"}`,
				limit: anonymous
					? settings.anonymousRateLimitPerMinute
					: settings.userRateLimitPerMinute,
				windowSeconds: 60,
			});
			if (!decision.allowed) throw new ActionAbort(m.error_rate_limited);
		};

		// -- Protocols, attachments and their indexing ----------------------------------------

		const extractors = createProviders<TextExtractor>(ctx.plugins);
		/** The plugins that registered one, enabled or not. */
		const extracting = new Set<PluginId>();
		const versionOf = ({ pluginId }: { pluginId: PluginId }) =>
			ctx.plugins.version(pluginId)!;

		const protocolJob = async (protocolId: string) => {
			const loaded = await loadProtocol(ctx, protocolId);
			const { texts, missing } = plannedTexts(
				loaded?.attachments ?? [],
				await storedTexts(ctx.db, protocolId),
				{
					extractors: extractors.list(),
					versionOf,
					maxBytes: (await globalValues()).extractMaxMegabytes * 1024 * 1024,
				},
			);
			const language =
				loaded === undefined
					? undefined
					: await languageOf(loaded.summary.typeId);
			await ctx.db.transaction(async (tx) => {
				await ensureOwnKinds(tx);
				if (loaded === undefined || language === undefined) {
					await removeProtocol(tx, protocolId);
					return;
				}
				await applyProtocol(tx, ctx.text.toPlainText, loaded, language, texts);
			});
			for (const attachmentId of missing) {
				await ctx.jobs.enqueue(
					"extract",
					{ protocolId, attachmentId },
					{ key: attachmentId },
				);
			}
		};
		ctx.jobs.define<{ protocolId: string }>(
			"protocol",
			async ({ protocolId }) => {
				await protocolJob(protocolId);
			},
		);
		const enqueueProtocol = (protocolId: string) =>
			ctx.jobs.enqueue("protocol", { protocolId }, { key: protocolId });

		/** Reads one attachment, keeps its text and indexes its protocol again. */
		ctx.jobs.define<{ protocolId: string; attachmentId: string }>(
			"extract",
			async ({ protocolId, attachmentId }) => {
				const file = await ctx.attachments.read(protocolId, attachmentId);
				if (file === undefined) return;
				const extractor = extractorOf(extractors.list(), file.mime);
				if (extractor === undefined) {
					// Its plugin was switched off in the meantime.
					await file.body.cancel();
					return;
				}
				const text = await extractText(
					extractor,
					{ ...file, protocolId },
					{
						timeoutMs: (await globalValues()).extractTimeoutSeconds * 1000,
						logger: ctx.logger,
					},
				);
				await storeText(ctx.db, {
					attachmentId,
					protocolId,
					extractor: extractor.key,
					version: versionOf(extractor),
					text: text ?? "",
					failed: text === undefined,
				});
				await enqueueProtocol(protocolId);
			},
		);

		/** Indexes every protocol again. */
		const enqueueProtocols = async () => {
			let after: string | undefined;
			for (;;) {
				const ids = await ctx.protocols.listIds({ after, limit: 200 });
				for (const id of ids) await enqueueProtocol(id);
				if (ids.length < 200) return;
				after = ids[ids.length - 1];
			}
		};
		ctx.jobs.define("protocols", enqueueProtocols);

		ctx.jobs.define<{ typeId: string }>("type", async ({ typeId }) => {
			let after: string | undefined;
			for (;;) {
				const page = await ctx.protocols.find({ typeId, after, limit: 200 });
				for (const protocol of page.protocols) {
					await enqueueProtocol(protocol.id);
				}
				if (page.next === undefined) return;
				after = page.next;
			}
		});

		const rebuildHook = ctx.hooks.defineHook(
			"rebuild",
			v.object({ runId: v.string() }),
		);
		/**
		 * Drops the kinds and the entries of plugins that have no enabled version (uninstalled, or disabled:
		 * the public API cannot tell the two apart). Their entries are hidden from every reader meanwhile, and
		 * they come back when the plugin syncs again.
		 */
		const removeUnprovided = async (tx: PluginDb) => {
			const registered = await tx
				.selectDistinct({ pluginId: searchSourceKind.pluginId })
				.from(searchSourceKind);
			const gone = registered
				.map((row) => row.pluginId)
				.filter((id) => ctx.plugins.version(id as PluginId) === undefined);
			if (gone.length === 0) return;
			await tx.delete(searchEntry).where(inArray(searchEntry.pluginId, gone));
			await tx
				.delete(searchSourceKind)
				.where(inArray(searchSourceKind.pluginId, gone));
		};
		ctx.jobs.define("rebuild", async () => {
			const runId = globalThis.crypto.randomUUID();
			// A file that could not be read gets another chance.
			await ctx.db
				.delete(attachmentText)
				.where(eq(attachmentText.failed, true));
			await enqueueProtocols();
			await ctx.db.transaction(async (tx) => {
				await ensureOwnKinds(tx);
				await removeUnprovided(tx);
				await ctx.hooks.run(rebuildHook, { runId }, { tx });
				await tx
					.insert(searchRebuild)
					.values({ id: 1, finishedAt: now(), runId })
					.onConflictDoUpdate({
						target: searchRebuild.id,
						set: { finishedAt: now(), runId },
					});
			});
		});

		/** A language change rewrites the entries of the meeting type (or of the default). */
		ctx.jobs.define<{ typeId?: string }>("relanguage", async ({ typeId }) => {
			const language = await languageOf(typeId);
			await ctx.db.transaction(async (tx) => {
				// raw-sql: the regconfig column takes the configuration's name as a cast.
				await tx
					.update(searchEntry)
					.set({ language: sql`${language}::regconfig` })
					.where(
						typeId === undefined
							? isNull(searchEntry.languageTypeId)
							: eq(searchEntry.languageTypeId, typeId),
					);
			});
		});

		ctx.hooks.after("document.indexed", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("protocol.update-meta", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("protocol.status-change", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("protocol.publish", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("protocol.unpublish", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await ctx.db.transaction((tx) => removeProtocol(tx, protocolId));
		});
		ctx.hooks.after("attachment.upload", ({ protocolId }) =>
			enqueueProtocol(protocolId),
		);
		ctx.hooks.after("attachment.delete", async ({ attachmentId }) => {
			await ctx.db.transaction(async (tx) => {
				await deleteEntries(tx, attachmentSource(attachmentId));
				await tx
					.delete(attachmentText)
					.where(eq(attachmentText.attachmentId, attachmentId));
			});
		});
		ctx.hooks.after("type.save", ({ typeId }) =>
			ctx.jobs.enqueue("type", { typeId }, { key: typeId }),
		);
		ctx.hooks.after(
			"settings.changed",
			async ({ pluginId, scope, scopeId, changed }) => {
				// Settings of other plugins are not this plugin's languages.
				const own = pluginId === ctx.id;
				if (
					own &&
					scope === "meetingType" &&
					scopeId !== undefined &&
					changed.includes("language")
				) {
					await ctx.jobs.enqueue(
						"relanguage",
						{ typeId: scopeId },
						{ key: scopeId },
					);
				}
				if (own && scope === "global" && changed.includes("defaultLanguage")) {
					await ctx.jobs.enqueue("relanguage", {}, { key: "global" });
				}
			},
		);
		/** Attachments are found by their texts only while the plugin that reads them is enabled. */
		const followExtractor = async (pluginId: string) => {
			if (extracting.has(pluginId as PluginId)) {
				await ctx.jobs.enqueue("protocols", {}, { key: "protocols" });
			}
		};
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId === ctx.id) {
				await ctx.jobs.enqueue("rebuild", {}, { key: "rebuild" });
			} else await followExtractor(pluginId);
		});
		ctx.hooks.after("plugin.disable", ({ pluginId }) =>
			followExtractor(pluginId),
		);

		// -- Actions and routes -------------------------------------------------------------------

		ctx.actions.define("query", {
			...declared.query,
			permission: PERMISSION_USE,
			handler: async (input, { db, actor, clientAddress }) => {
				await consume(actor, clientAddress);
				return answer(db, input);
			},
		});
		ctx.actions.define("filters", {
			...declared.filters,
			permission: PERMISSION_USE,
			handler: async (_input, { db, actor }) => {
				await requireOffered(actor);
				return filtersOf(await kindsOf(db));
			},
		});
		ctx.routes.add({
			method: "GET",
			path: "/query",
			input: queryParams,
			output: resultsView,
			permission: PERMISSION_USE,
			handler: async (input, { db, actor, clientAddress }) => {
				await consume(actor, clientAddress);
				return answer(db, input);
			},
		});
		ctx.actions.define("overview", {
			...declared.overview,
			permission: PERMISSION_MANAGE,
			handler: async (_input, { db }) => {
				const kinds = await kindsOf(db);
				// raw-sql: a count per kind is an aggregate, which the builder spells with a cast.
				const counts = await db
					.select({
						kind: searchEntry.kind,
						entries: sql<number>`count(*)::int`,
					})
					.from(searchEntry)
					.groupBy(searchEntry.kind);
				const [last] = await db
					.select()
					.from(searchRebuild)
					.where(eq(searchRebuild.id, 1));
				return {
					kinds: kinds.map((kind) => ({
						id: kind.id,
						label: textOf(kind.label),
						entries: Number(
							counts.find((row) => row.kind === kind.id)?.entries ?? 0,
						),
					})),
					...(extractors.list().length === 0
						? {}
						: {
								attachments: {
									read: await ctx.db.$count(
										attachmentText,
										eq(attachmentText.failed, false),
									),
									failed: await ctx.db.$count(
										attachmentText,
										eq(attachmentText.failed, true),
									),
								},
							}),
					...(last?.finishedAt === undefined || last.finishedAt === null
						? {}
						: { rebuiltAt: last.finishedAt }),
				};
			},
		});
		ctx.actions.define("rebuild", {
			...declared.rebuild,
			permission: PERMISSION_MANAGE,
			handler: async (_input, { db }) => {
				await ctx.jobs.enqueue("rebuild", {}, { key: "rebuild" });
				await ctx.audit.write(db, {
					action: "search.rebuild",
					subject: PLUGIN_ID,
					data: {},
				});
				return { started: true };
			},
		});

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => ({
				...v.parse(typeSettings, await ctx.settings.type(typeId).get()),
				defaultLanguage: await languageOf(),
			}),
		});
		// The hook on `settings.changed` rewrites the type's entries in the new language.
		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, language }, { db }) => {
				// `null` clears the setting.
				await ctx.settings
					.type(typeId)
					.set({ language: language ?? null } as never);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return { saved: true };
			},
		});

		/** Anonymous search is offered when its setting is on and at least one type allows anonymous reading. */
		ctx.actions.define("availability", {
			...declared.availability,
			permission: PERMISSION_USE,
			handler: async () => {
				if (!(await globalValues()).anonymousSearch) {
					return { anonymous: false };
				}
				// Whether there is anything at all for visitors is the same for everybody.
				const flags = await ctx.asAnonymous(async () => {
					const types = await ctx.types.readable({ level: "public" });
					return Promise.all(
						types.map((type) => ctx.protocols.getType(type.id)),
					);
				});
				return {
					anonymous: flags.some((type) => type?.anonymousRead === true),
				};
			},
		});

		// The public search page is a result listing, not content: search engines never index it (SPEC §9.8).
		ctx.hooks.resolve("seo.indexing", ({ page }) =>
			page.kind === "plugin-page" && page.pluginId === ctx.id
				? "noindex"
				: undefined,
		);

		// -- The push API for other plugins -------------------------------------------------

		/** Writes an entry: the kind must be the caller's, and its facets must match the kind's. */
		const upsert = async (
			caller: PluginId,
			input: unknown,
			syncRun: string | undefined,
		) => {
			const entry = parseInput(entrySchema, input, "entry");
			checkSourceKey(entry.kind, entry.sourceKey);
			if (
				entry.access === "internal" &&
				!("typeIds" in entry.audience && entry.audience.typeIds.length > 0)
			) {
				throw new SearchInputError(
					"an internal entry needs the meeting types that may read it",
				);
			}
			const language = await languageOf(entry.languageTypeId);
			await ctx.db.transaction(async (tx) => {
				const kind = await ownedKind(tx, caller, entry.kind);
				const facets = checkFacets(kind.facets, entry.facets);
				const row: EntryRow = rowOf(
					entry,
					{
						pluginId: caller,
						protocolId: null,
						language,
						facets,
						badges: (entry.badges ?? []).map((badge) => ({
							label: badge.label.key,
							icon: badge.icon,
						})),
						anonymous: false,
					},
					ctx.logger,
				);
				await writeEntry(tx, row, syncRun ?? "");
			});
		};

		return exportsFor((caller): SearchExports => ({
			query: async ({ clientAddress, ...query }) => {
				const actor = ctx.actor();
				if (actor.kind !== "system") await consume(actor, clientAddress);
				const kinds = await kindsOf(ctx.db);
				return resultsFor(ctx.db, wantedByPlugin(query, kinds), kinds);
			},
			registerExtractor: (extractor) => {
				extractors.register(caller, extractor);
				extracting.add(caller);
			},
			registerSourceKind: async (kind) => {
				requireSystem(ctx, "registerSourceKind");
				await ctx.db.transaction((tx) => registerKind(tx, caller, kind, now()));
			},
			upsertEntry: async (input, options) => {
				requireSystem(ctx, "upsertEntry");
				await upsert(caller, input, options?.syncRun);
			},
			removeEntry: async (sourceKey, access) => {
				requireSystem(ctx, "removeEntry");
				if (!sourceKey.startsWith(`${caller}/`)) {
					throw new SearchInputError(
						`source key ${sourceKey} is not ${caller}'s`,
					);
				}
				await ctx.db.transaction((tx) => deleteEntries(tx, sourceKey, access));
			},
			beginSync: async (kind) => {
				requireSystem(ctx, "beginSync");
				await ctx.db.transaction((tx) => ownedKind(tx, caller, kind));
				return globalThis.crypto.randomUUID();
			},
			endSync: async (kind, syncRun) => {
				requireSystem(ctx, "endSync");
				await ctx.db.transaction(async (tx) => {
					await ownedKind(tx, caller, kind);
					await endKindSync(tx, kind, syncRun);
				});
			},
			toPlainText: (markdown) => ctx.text.toPlainText(markdown),
		}));
	},
});
