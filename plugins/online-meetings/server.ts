import { defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { declared } from "./actions.ts";
import manifest, { type TypeSettings, typeSettings } from "./manifest.ts";
import { joinLink, joinPage, signInPage } from "./paths.ts";
import { type Provider, providerOf, type Room } from "./providers.ts";
import { personIdOf, readRoomKey, roomIdOf, roomNameOf } from "./room.ts";
import { checkForm } from "./type-settings.ts";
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

export default defineServer({
	manifest,
	actions: declared,
	pages: { "/join": { load: "status" } },
	setup: (ctx) => {
		const roomUrl = (protocolId: string) =>
			`${ctx.config.baseUrl}${joinLink(protocolId)}`;
		const settingsOf = async (typeId: string): Promise<TypeSettings> =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get());

		/** The room of a protocol, when the actor may enter it at some time and people meet there. */
		const meetingFor = async (
			actor: { kind: string; id?: string },
			protocolId: string,
		) => {
			// Like the URL of any meeting, the room is for the readers of the internal parts.
			if (!(await ctx.access.canReadInternal(actor, protocolId))) return;
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol === undefined) return;
			const settings = await settingsOf(protocol.typeId);
			const provider = providerOf(settings, ctx.http);
			if (provider === undefined) return;
			// The meeting block may name another place, and then people meet there.
			const url = await ctx.plugins
				.get("builtin:meetings")
				?.meetingUrlOf(protocolId);
			if (url !== roomUrl(protocolId)) return;

			const timeZone = await ctx.time.getTimezone({
				protocol: { id: protocolId },
				meetingType: { id: protocol.typeId },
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
				providerOf(await settingsOf(typeId), ctx.http) === undefined
					? undefined
					: roomUrl(protocolId),
		);

		ctx.actions.define("status", {
			...declared.status,
			permission: "core:protocol.read",
			protocol: "protocol",
			handler: async ({ protocol: protocolId }, { actor }) => {
				const meeting = await meetingFor(actor, protocolId);
				if (meeting === undefined) return { state: "none" as const };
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
			},
		});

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
						ctx.logger.warn(
							{ protocolId, reason: (error as Error).message },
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
				const meeting = await meetingFor(actor, protocolId);
				if (meeting?.state !== "open") return to(joinPage(protocolId));

				const { provider, window, now, roomName, protocol } = meeting;
				const key = await readRoomKey(db, ctx.secrets);
				const failedPage = joinPage(protocolId, true);
				const room: Room = {
					id: roomIdOf(key, protocolId),
					name: roomName,
					leaveUrl: `${ctx.config.baseUrl}/protocols/${protocol.slug}`,
					failedUrl: `${ctx.config.baseUrl}${failedPage}`,
				};
				if (!(await opened(provider, room, protocolId))) return to(failedPage);
				const person = {
					id: personIdOf(key, user.id),
					name: user.name,
					moderator: await ctx.access.canEdit(actor, protocolId),
				};
				return to(
					await provider.joinUrl(room, person, { now, closes: window.closes }),
				);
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
					jitsiSecretStored: Boolean(jitsiSecret),
					bbbSecretStored: Boolean(bbbSecret),
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...form }, { db, actor }) => {
				const checked = checkForm(form, await settingsOf(typeId));
				if ("problem" in checked) return checked;
				await ctx.settings.type(typeId).set(checked.patch as never);
				await ctx.cache.invalidate(db, ROOMS);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
					data: { provider: form.provider },
					actor,
				});
				return {};
			},
		});
	},
});
