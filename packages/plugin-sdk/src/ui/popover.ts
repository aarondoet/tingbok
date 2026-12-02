/** What a popover's or a menu's `trigger` snippet spreads onto its button. */
export type PopoverTrigger = {
	/** Opens and closes the layer, also without JavaScript. */
	popovertarget: string;
	/** Makes the button the layer's anchor. */
	style: string;
	"aria-haspopup"?: "menu" | "dialog";
};
