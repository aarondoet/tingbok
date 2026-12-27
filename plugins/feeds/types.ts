/*
 * The public types of `tingbok:feeds`: the point that changes or drops an entry, and feeds of other plugins
 * (`ctx.plugins.extend("tingbok:feeds", …)`).
 */
import type {
	HookSpec,
	PluginId,
	SeoAppPageRef,
	SeoPageRef,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";

/** What a feed says about something. Everybody can read it. */
export interface EntryContent {
	title: string;
	/** An absolute http(s) address that everybody can open. */
	url: string;
	/** A few words, shown as a paragraph. Of a protocol it is the date of the meeting. */
	summary?: string | undefined;
	/** Shown as a list. Of a protocol these are the titles of its agenda items. */
	items?: readonly string[] | undefined;
	/** HTML that is shown instead of `summary` and `items`. It goes into the feed as it is. */
	html?: string | undefined;
}

/** What an entry is about: a published protocol, or an entry of another plugin's feed. */
export type EntrySource =
	| { kind: "protocol"; protocolId: string; typeId: string }
	| { kind: "plugin"; plugin: PluginId; feed: string; id: string };

/** An entry of a feed of another plugin. */
export interface PluginFeedEntry extends EntryContent {
	/** Stays the same when the entry changes, and is never used again: readers know an entry by it. */
	id: string;
	/** When it was published or last changed enough to be read again. The newest entries come first. */
	publishedAt: Temporal.Instant;
}

/** A feed of another plugin, offered as Atom and RSS. While its plugin is off, its address is unknown. */
export interface PluginFeed {
	/** Lower-case words, unique in the plugin. It is part of the address, so do not change it. */
	id: string;
	/** Its name in a language, as feed readers list it. */
	title(locale: string): string;
	/** What it holds, in a language. */
	description(locale: string): string;
	/**
	 * The entries, at most `limit` of them, with their texts in the language `locale`. It runs with the rights of
	 * a visitor, since everybody gets the same feed. The entries are kept for a short while; `refresh` drops them.
	 */
	load(options: {
		limit: number;
		locale: string;
	}): Promise<readonly PluginFeedEntry[]>;
	/** On which public pages feed readers find it. Without this, on all that name the feed of the site. */
	isLinkedOn?(page: SeoPageRef | SeoAppPageRef): boolean;
}

/** The server-side exports of `tingbok:feeds`. */
export interface FeedsExports {
	/** Adds a feed. Call it with `ctx.plugins.extend` in your setup. */
	registerFeed(feed: PluginFeed): void;
	/** The absolute addresses of a feed of the calling plugin. */
	addressOf(id: string): { atom: string; rss: string };
	/**
	 * Makes every instance read all feeds again. Call it once a change is stored that your feed or your handler of
	 * `tingbok:feeds/entry` shows. Without it, the change shows within half a minute.
	 */
	refresh(): Promise<void>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"tingbok:feeds": FeedsExports;
	}
	interface PluginHookPoints {
		/**
		 * Around each entry of each feed. `next()` gives the entry, or nothing when another handler dropped it; return
		 * it, a changed one, or nothing to leave it out. The entry of a handler that fails is left out as well.
		 */
		"tingbok:feeds/entry": HookSpec<
			{
				source: EntrySource;
				/** The language of the feed. */
				locale: string;
			},
			"wrap",
			EntryContent | undefined
		>;
	}
}
