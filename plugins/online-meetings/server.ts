import {
	createProviders,
	defineServer,
	exportsFor,
	type I18nKey,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { declared, type RoomAnswer } from "./actions.ts";
import manifest, { type TypeSettings, typeSettings } from "./manifest.ts";
import { joinLink, joinPage, signInPage } from "./paths.ts";
import { type Provider, providerOf } from "./providers.ts";
import { personIdOf, readRoomKey, roomIdOf, roomNameOf } from "./room.ts";
import { checkForm } from "./type-settings.ts";
import type { OnlineMeetingsExports, Room, VideoProvider } from "./types.ts";
import { stateOf, windowOf } from "./window.ts";

/** The link behind the button takes any text for a protocol; only an ID is looked up. */
const protocolIdSchema = v.pipe(v.string(), v.uuid());

const PERMISSION_TYPE = "core:meeting-type.manage";

/** The cache topic of the rooms that were opened: a change of the settings drops them all. */
const ROOMS = "rooms";

/**
 * How long everybody who joins shares the answer of one call to the video server, good or bad. A room nobody
 * enters stays open for minutes, so an answer this old still holds; after a failure this is the wait.
 */
const OPENED_TTL = { seconds: 10 };

const joinedEvent = v.object({
	protocolId: v.string(),
	typeId: v.string(),
	userId: v.string(),
	moderator: v.boolean(),
});

/** The text of a message another plugin gave as a label. */
const textOf = (label: I18nKey) => (label as unknown as () => string)();

export default defineServer({
	manifest,
	actions: declared,
	pages: { "/join": { load: "status" } },
	setup: (ctx) => {
		const roomUrl = (protocolId: string) =>
			`${ctx.config.baseUrl}${joinLink(protocolId)}`;
		const settingsOf = async (typeId: string): Promise<TypeSettings> =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get());

		const joined = ctx.events.define("meeting.joined", joinedEvent);
		const services = createProviders<VideoProvider>(ctx.plugins);
		/** What runs the meetings of a type; nothing while it is not set up or its plugin is off. */
		const providerFor = async (
			typeId: string,
			settings: TypeSettings,
		): Promise<Provider | undefined> => {
			const own = providerOf(settings, ctx.http);
			if (own !== undefined) return own;
			const service = services.get(settings.provider)?.provider;
			return service && ((await service.isReady?.(typeId)) ?? true)
				? service
				: undefined;
		};

		/** The room of a protocol, when the caller may enter it at some time and people meet there. */
		const meetingFor = async (protocolId: string) => {
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol === undefined) return;
			// Like the URL of any meeting, the room is for the readers of the internal parts.
			if (!(await ctx.access.canReadInternal(protocolId))) return;
			const settings = await settingsOf(protocol.typeId);
			const provider = await providerFor(protocol.typeId, settings);
			if (provider === undefined) return;
			// The meeting block may name another place, and then people meet there.
			const url = await ctx.plugins
				.get("builtin:meetings")
				?.meetingUrlOf(protocolId);
			if (url !== roomUrl(protocolId)) return;

			const timeZone = await ctx.time.getTimezone({
				protocolId,
				typeId: protocol.typeId,
			});
			const window = windowOf(protocol.date, {
				openMinutes: settings.openMinutes,
				timeZone,
			});
			const type = await ctx.protocols.getType(protocol.typeId);
			const now = Temporal.Now.instant();
			return {
				protocol,
				provider,
				window,
				timeZone,
				now,
				state: stateOf(window, protocol.status, now),
				roomName: roomNameOf(type!.name, protocol.date),
			};
		};

		// What the meetings plugin shows and sends for a meeting whose block names no URL.
		ctx.hooks.resolve(
			"builtin:meetings/meeting.url",
			async ({ protocolId, typeId }) =>
				(await providerFor(typeId, await settingsOf(typeId))) === undefined
					? undefined
					: roomUrl(protocolId),
		);

		const roomOf = async (protocolId: string): Promise<RoomAnswer> => {
			const meeting = await meetingFor(protocolId);
			if (meeting === undefined) return { state: "none" };
			const { state, window, now, timeZone, roomName, protocol } = meeting;
			const shown = { room: roomName, slug: protocol.slug };
			if (state === "ended") return { state, ...shown };
			if (state === "open") {
				return { state, ...shown, joinUrl: joinLink(protocolId) };
			}
			return {
				state,
				...shown,
				opensAt: window.opens
					.toZonedDateTimeISO(timeZone)
					.toPlainDateTime()
					.toString({ smallestUnit: "minute" }),
				opensInSeconds: Math.ceil(
					now.until(window.opens).total({ unit: "seconds" }),
				),
			};
		};

		ctx.actions.define("status", {
			...declared.status,
			permission: "core:protocol.read",
			protocol: "protocol",
			handler: ({ protocol }) => roomOf(protocol),
		});

		const failed = (protocolId: string, error: unknown, what: string) =>
			ctx.logger.warn({ protocolId, reason: (error as Error).message }, what);

		/** Opens the room, once for everybody who joins within a few seconds. False when the server did not. */
		const opened = async (
			provider: Provider,
			room: Room,
			protocolId: string,
		): Promise<boolean> => {
			if (provider.open === undefined) return true;
			return ctx.cache.cached(
				`room:${protocolId}`,
				async () => {
					try {
						await provider.open!(room);
						return true;
					} catch (error) {
						failed(
							protocolId,
							error,
							"The video server did not open the room of a meeting",
						);
						return false;
					}
				},
				{ invalidatedBy: ROOMS, ttl: OPENED_TTL },
			);
		};

		// The link into a room. A visitor signs in first; everybody else it cannot send on gets the join page, which
		// says when the room opens.
		ctx.routes.add({
			method: "GET",
			path: "/join/:protocol",
			auth: "public",
			handler: async (_input, { actor, db, params }) => {
				const protocolId = params["protocol"]!;
				const to = (location: string) =>
					new Response(null, {
						status: 303,
						headers: {
							location,
							// The link is personal, and it lets its owner in.
							"cache-control": "no-store",
							"referrer-policy": "no-referrer",
						},
					});
				if (actor.kind === "anonymous") return to(signInPage(protocolId));
				const user =
					actor.kind === "user" && v.is(protocolIdSchema, protocolId)
						? await ctx.users.get(actor.id!)
						: undefined;
				if (user === undefined) return to(joinPage(protocolId));
				const meeting = await meetingFor(protocolId);
				if (meeting?.state !== "open") return to(joinPage(protocolId));

				const { provider, window, now, roomName, protocol } = meeting;
				const key = await readRoomKey(db, ctx.secrets);
				const failedPage = joinPage(protocolId, true);
				const room: Room = {
					id: roomIdOf(key, protocolId),
					name: roomName,
					leaveUrl: `${ctx.config.baseUrl}/protocols/${protocol.slug}`,
					failedUrl: `${ctx.config.baseUrl}${failedPage}`,
					protocolId,
					typeId: protocol.typeId,
				};
				if (!(await opened(provider, room, protocolId))) return to(failedPage);
				const person = {
					id: personIdOf(key, user.id),
					name: user.name,
					moderator: await ctx.access.canEdit(protocolId),
					userId: user.id,
				};
				let link: string;
				try {
					link = await provider.joinUrl(room, person, { now, ...window });
				} catch (error) {
					failed(
						protocolId,
						error,
						"The video server gave no link into the room of a meeting",
					);
					return to(failedPage);
				}
				const { typeId } = protocol;
				const { userId, moderator } = person;
				await joined.emit(db, { protocolId, typeId, userId, moderator });
				return to(link);
			},
		});

		// -- The section of the meeting type form ---------------------------------------------------------

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => {
				const { jitsiSecret, bbbSecret, ...rest } = await settingsOf(typeId);
				return {
					...rest,
					services: services.list().map(({ key, provider: { label } }) => ({
						key,
						label: textOf(label),
					})),
					jitsiSecretStored: Boolean(jitsiSecret),
					bbbSecretStored: Boolean(bbbSecret),
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...form }, { db }) => {
				const checked = checkForm(
					form,
					await settingsOf(typeId),
					(provider) => services.get(provider) !== undefined,
				);
				if ("problem" in checked) return checked;
				await ctx.settings.type(typeId).set(checked.patch as never);
				await ctx.cache.invalidate(db, ROOMS);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
					data: { provider: form.provider },
				});
				return {};
			},
		});

		return exportsFor((caller): OnlineMeetingsExports => ({
			registerProvider: (service) => services.register(caller, service),
			roomOf,
		}));
	},
});
