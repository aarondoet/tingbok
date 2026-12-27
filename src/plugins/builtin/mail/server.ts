import {
	createProviders,
	defineServer,
	exportsFor,
	type I18nKey,
	perLanguage,
	requireSystem,
	rulePreview,
	type RulePreviewInput,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import manifest, {
	globalSettings,
	hasCompleteTemplate,
	recipientRow,
	ruleMailConfig as ruleMailConfigSchema,
	template,
	typeSettings,
} from "./manifest.ts";
import { HANDLE_WARNINGS, handleWarnings, parseTarget } from "./recipients.ts";
import { DELIVERY_STATES, type DeliveryState } from "./schema.ts";
import {
	fanOutPublication,
	mailHooks,
	isoOf,
	listDeliveries,
	MailInputError,
	type MailDeps,
	type NewFile,
	nextPurgeDay,
	purgeExpired,
	purgeSlot,
	queueSend,
	retryFailed,
	SELF,
	sendQueued,
} from "./service.ts";
import { smtpSettingsOf, smtpTransport } from "./transport.ts";
import { SAMPLES, templateProblems } from "./templates.ts";
import type { MailExports, MailTransport, RecipientType } from "./types.ts";
import {
	previewRuleMail,
	queueRuleMails,
	ruleMailKindOf,
	testRuleMail,
} from "./invitations.ts";

const deliveryId = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const MAX_LOG_ROWS = 200;

/** The administrators' actions: the log, a retry and a test mail. All need `builtin:mail.manage`. */
const PERMISSION = "builtin:mail.manage";

/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";

const PERMISSION_RECIPIENT_TYPES = "builtin:mail.recipient-types";

/** The text of a message without inputs, in the language of the request. */
const textOf = (label: I18nKey) => (label as unknown as () => string)();

const deliveryView = v.object({
	id: v.string(),
	kind: v.picklist(["publish", "send", "test"]),
	state: v.picklist(DELIVERY_STATES),
	sender: v.optional(v.string()),
	to: v.string(),
	cc: v.array(v.string()),
	subject: v.string(),
	attempts: v.number(),
	lastError: v.optional(v.string()),
	createdAt: v.string(),
	sentAt: v.optional(v.string()),
	retryable: v.boolean(),
});

/** The type's settings as its section of the meeting type form holds them. */
const typeForm = v.object({
	recipients: v.array(recipientRow),
	dryRun: v.boolean(),
	templates: perLanguage(template),
});

const declared = {
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			...typeForm.entries,
			/** The languages of the instance, which the form offers a template in. */
			languages: v.array(v.string()),
		}),
	},
	/** The kinds of recipients other plugins add, for the forms. */
	recipientTypes: {
		input: v.object({}),
		output: v.array(
			v.object({
				key: v.string(),
				label: v.string(),
				valueLabel: v.optional(v.string()),
			}),
		),
	},
	/** What the mails can be sent through besides SMTP, and what is chosen (empty for SMTP). */
	transports: {
		input: v.object({}),
		output: v.object({
			chosen: v.string(),
			/** Whether mails can be sent now. */
			ready: v.boolean(),
			transports: v.array(v.object({ key: v.string(), label: v.string() })),
		}),
	},
	chooseTransport: {
		input: v.object({ key: v.pipe(v.string(), v.maxLength(200)) }),
		output: v.object({ outcome: v.picklist(["saved", "unknown"]) }),
	},
	saveTypeSettings: {
		input: v.object({ typeId: v.string(), ...typeForm.entries }),
		output: v.object({
			/** Nothing was saved: the places of the recipients that are neither an address nor a handle. */
			invalid: v.array(v.number()),
			/** Nothing was saved: there are recipients, and no language has a complete template. */
			noTemplate: v.boolean(),
			/** Nothing was saved: the texts of the templates that cannot be rendered, and why. */
			broken: v.array(
				v.object({
					language: v.string(),
					field: v.picklist(["subject", "body"]),
					message: v.string(),
				}),
			),
			/** Saved, but these handles reach nobody now. */
			warnings: v.array(
				v.object({ target: v.string(), reason: v.picklist(HANDLE_WARNINGS) }),
			),
		}),
	},
	deliveries: {
		input: v.object({
			state: v.optional(v.picklist(DELIVERY_STATES)),
			limit: v.optional(
				v.pipe(
					v.number(),
					v.integer(),
					v.minValue(1),
					v.maxValue(MAX_LOG_ROWS),
				),
				100,
			),
		}),
		output: v.array(deliveryView),
	},
	retry: {
		input: v.object({ deliveryId }),
		output: v.object({
			outcome: v.picklist(["queued", "not-retryable", "not-found"]),
		}),
	},
	testMail: {
		input: v.object({ to: v.pipe(v.string(), v.trim(), v.maxLength(320)) }),
		output: v.object({ deliveryId: v.string(), state: v.string() }),
	},
	previewRule: rulePreview,
	testRule: rulePreview,
};

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		registerDatasets(ctx.datasets, { access: ctx.access });
		// Defines the mail's hook points now, so they exist before the first mail is written.
		const hooks = mailHooks(ctx);
		const transports = createProviders<MailTransport>(ctx.plugins);
		const recipientTypes = createProviders<RecipientType>(ctx.plugins);
		const settingsNow = async () =>
			v.parse(globalSettings, await ctx.settings.global.get());

		/** What sends the mails now. Without the chosen plugin nothing does: SMTP never takes its place by itself. */
		const transportNow = async () => {
			const { transport: chosen, smtp } = await settingsNow();
			if (chosen === "") {
				const settings = smtpSettingsOf(smtp);
				return settings && smtpTransport(settings);
			}
			const found = transports.get(chosen)?.provider;
			return found === undefined || (await found.isConfigured?.()) === false
				? undefined
				: found;
		};
		// An action passes its transaction's `db`: its connection is held by the transaction, so a query on the
		// plugin's pool would wait for a second connection (the pool has two) and could wait forever.
		const deps = (db: MailDeps["db"] = ctx.db): MailDeps => ({
			db,
			// The calendar plugin, when it runs, writes the invitation's event; its UID names the protocol, so a
			// repeated invitation carries the same event.
			invitationIcs: async (protocol) => {
				const calendar = ctx.plugins.get("builtin:calendar");
				if (calendar === undefined) return undefined;
				const zone = await ctx.time.getTimezone({ protocolId: protocol.id });
				// The online meeting URL, when meetings runs and the protocol has one.
				const url = await ctx.plugins
					.get("builtin:meetings")
					?.meetingUrlOf(protocol.id);
				return calendar.buildICS([
					{
						event: {
							uid: `invitation-${protocol.id}@${new URL(ctx.config.baseUrl).host}`,
							stamp: Temporal.Now.instant(),
							title: protocol.title,
							start: protocol.date,
							...(url === undefined ? {} : { url }),
							status: "CONFIRMED",
						},
						zone,
					},
				]);
			},
			storage: ctx.storage,
			rateLimit: ctx.rateLimit,
			now: () => Temporal.Now.instant(),
			newId: () => crypto.randomUUID(),
			audit: (tx, entry) => ctx.audit.write(tx, entry),
			// The job's key names the mail and the instant it is due, so a second enqueue of the same
			// send at the same instant is a no-op, and a later retry is a new job.
			enqueue: (id, startAfter) =>
				ctx.jobs.enqueue(
					"send",
					{ deliveryId: id },
					{ key: `send:${id}:${isoOf(startAfter)}`, startAfter },
				),
			transport: transportNow,
			global: async () => {
				const settings = await settingsNow();
				return {
					sendsPerMinute: settings.sendsPerMinute,
					deliveryLogRetentionDays: settings.deliveryLogRetentionDays,
				};
			},
			typeConfig: async (typeId) => {
				const settings = v.parse(
					typeSettings,
					await ctx.settings.type(typeId).get(),
				);
				return {
					recipients: settings.recipients,
					dryRun: settings.dryRun,
					templates: settings.templates,
				};
			},
			protocols: ctx.protocols,
			people: () => ctx.plugins.get("builtin:people"),
			recipientTypes: (key) => recipientTypes.get(key)?.provider,
			...hooks,
		});

		// A publication mails its recipients. The `after` handler runs at least once; the keys make a repeat a no-op.
		ctx.hooks.after("protocol.publish", async ({ protocolId, typeId }) => {
			await ensurePurge();
			await fanOutPublication(deps(), { protocolId, typeId });
		});

		ctx.jobs.define<{ deliveryId: string }>("send", ({ deliveryId: id }) =>
			sendQueued(deps(), id),
		);

		// A rule run hands its invitation or lock notice to this plugin (at least once): the keys of its mails make a
		// repeated event queue nothing new.
		ctx.hooks.after("rule.action", async (run) => {
			const kind = ruleMailKindOf(run.actionId);
			if (kind === undefined) return;
			await ensurePurge();
			await queueRuleMails(deps(), {
				kind,
				ruleRunId: run.ruleRunId,
				protocolId: run.protocolId,
				typeId: run.typeId,
				config: run.config,
			});
		});

		// The daily purge: each run queues the next day's run. Setup does not queue it (the snapshot of the API runs
		// setup without a database); the first mail that is written queues the run that is due, and the key of a
		// day's run makes every later call a no-op while it is pending.
		const schedulePurge = (day: Temporal.PlainDate) =>
			ctx.jobs.enqueue(
				"purge",
				{ day: day.toString() },
				{ key: `purge:${day.toString()}`, startAfter: purgeSlot(day) },
			);
		ctx.jobs.define<{ day: string }>("purge", async ({ day }) => {
			await purgeExpired(deps());
			await schedulePurge(Temporal.PlainDate.from(day).add({ days: 1 }));
		});
		const ensurePurge = () => schedulePurge(nextPurgeDay(deps().now()));

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => {
				const { recipients, dryRun, templates } =
					await deps().typeConfig(typeId);
				return {
					recipients,
					dryRun,
					templates: { ...templates },
					languages: [...ctx.languages()],
				};
			},
		});

		ctx.actions.define("recipientTypes", {
			...declared.recipientTypes,
			permission: PERMISSION_RECIPIENT_TYPES,
			handler: async () =>
				recipientTypes.list().map(({ key, provider: { label, value } }) => ({
					key,
					label: textOf(label),
					...(value === undefined ? {} : { valueLabel: textOf(value) }),
				})),
		});

		ctx.actions.define("transports", {
			...declared.transports,
			permission: PERMISSION,
			handler: async () => ({
				chosen: (await settingsNow()).transport,
				ready: (await transportNow()) !== undefined,
				transports: transports.list().map(({ key, provider }) => ({
					key,
					label: textOf(provider.label),
				})),
			}),
		});

		ctx.actions.define("chooseTransport", {
			...declared.chooseTransport,
			permission: PERMISSION,
			handler: async ({ key }, { db }) => {
				if (key !== "" && transports.get(key) === undefined) {
					return { outcome: "unknown" };
				}
				await ctx.settings.global.set({ transport: key });
				await ctx.audit.write(db, {
					action: "transport.chosen",
					subject: key === "" ? "smtp" : key,
				});
				return { outcome: "saved" };
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...form }, { db }) => {
				const invalid = form.recipients.flatMap(({ target }, index) =>
					parseTarget(target) === undefined ? [index] : [],
				);
				// Without recipients the form does not show the templates, and nothing uses them.
				const used = form.recipients.length > 0;
				const noTemplate = used && !hasCompleteTemplate(form.templates);
				const broken = used
					? templateProblems(form.templates, SAMPLES.publication)
					: [];
				if (invalid.length > 0 || noTemplate || broken.length > 0) {
					return { invalid, noTemplate, broken, warnings: [] };
				}
				await ctx.settings.type(typeId).set(form);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return {
					invalid,
					noTemplate,
					broken,
					warnings: await handleWarnings(
						form.recipients,
						ctx.plugins.get("builtin:people"),
						(key) => recipientTypes.get(key)?.provider,
					),
				};
			},
		});

		ctx.actions.define("deliveries", {
			...declared.deliveries,
			permission: PERMISSION,
			handler: async (input, { db }) =>
				listDeliveries(deps(db), {
					...(input.state !== undefined
						? { state: input.state as DeliveryState }
						: {}),
					limit: input.limit,
				}),
		});

		ctx.actions.define("retry", {
			...declared.retry,
			permission: PERMISSION,
			handler: async (input, { actor, db }) => ({
				outcome: await retryFailed(deps(db), input.deliveryId, actor.id),
			}),
		});

		ctx.actions.define("testMail", {
			...declared.testMail,
			permission: PERMISSION,
			handler: async (input, { actor, db }) => {
				await ensurePurge();
				const queued = await queueSend(deps(db), {
					kind: "test",
					sender: SELF,
					idempotencyKey: `test:${crypto.randomUUID()}`,
					to: input.to,
					subject: m.test_subject(),
					text: m.test_body(),
					...(actor.id !== undefined ? { requestedBy: actor.id } : {}),
				});
				return { deliveryId: queued.deliveryId, state: queued.state };
			},
		});

		/**
		 * The editor's preview and test of a rule mail, for the config on the screen (saved or not), by those who may
		 * change the rules of the type. Answers why there is nothing to show, or `undefined`.
		 */
		const refusalOf = async (input: RulePreviewInput) => {
			if (!v.safeParse(ruleMailConfigSchema, input.config).success) {
				return m.rule_invalid_config();
			}
			const protocol = await ctx.protocols.get(input.protocolId);
			return protocol?.typeId === input.typeId
				? undefined
				: m.rule_protocol_not_found();
		};

		ctx.actions.define("previewRule", {
			...declared.previewRule,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async (input, { db }) => {
				const refusal = await refusalOf(input);
				if (refusal !== undefined) return { notice: refusal };
				const rendered = await previewRuleMail(deps(db), input);
				return rendered === undefined
					? { notice: m.rule_no_template() }
					: {
							title: m.rule_preview_subject({ subject: rendered.subject }),
							text: rendered.body,
						};
			},
		});

		ctx.actions.define("testRule", {
			...declared.testRule,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async (input, { actor, db }) => {
				const refusal = await refusalOf(input);
				if (refusal !== undefined) return { notice: refusal };
				// A test goes to the own address of whoever asks; a call without a user has none.
				const user =
					actor.id === undefined ? undefined : await ctx.users.get(actor.id);
				if (actor.id === undefined || user === undefined || user.email === "") {
					return { notice: m.rule_test_no_address() };
				}
				if ((await transportNow()) === undefined) {
					return { notice: m.reason_not_configured() };
				}
				await ensurePurge();
				const sent = await testRuleMail(deps(db), {
					...input,
					to: user.email,
					requestedBy: actor.id,
				});
				return {
					notice:
						sent === undefined ? m.rule_no_template() : m.rule_test_queued(),
				};
			},
		});

		// The library API: another plugin sends through it, with a key it names.
		return exportsFor((caller): MailExports => ({
			isConfigured: async () => (await transportNow()) !== undefined,
			registerTransport: (transport) => transports.register(caller, transport),
			registerRecipientType: (type) => recipientTypes.register(caller, type),
			sendMail: async (input) => {
				requireSystem(ctx, "sendMail");
				await ensurePurge();
				if (
					input.idempotencyKey.trim() === "" ||
					input.idempotencyKey.length > 200
				) {
					throw new MailInputError(
						"The idempotency key is 1 to 200 characters",
					);
				}
				const files: NewFile[] = (input.attachments ?? []).map((file) => ({
					filename: file.filename,
					content: file.content,
					contentType: file.contentType ?? "application/octet-stream",
				}));
				const queued = await queueSend(deps(), {
					kind: "send",
					sender: caller,
					idempotencyKey: `send:${input.idempotencyKey}`,
					to: input.to,
					...(input.cc !== undefined ? { cc: input.cc } : {}),
					...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
					subject: input.subject,
					...(input.text !== undefined ? { text: input.text } : {}),
					...(input.html !== undefined ? { html: input.html } : {}),
					files,
					...(input.locale !== undefined ? { locale: input.locale } : {}),
				});
				return {
					deliveryId: queued.deliveryId,
					state: queued.state,
					duplicate: queued.duplicate,
				};
			},
		}));
	},
});
