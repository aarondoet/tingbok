/** The default template shipped in the repository (`templates/default/`): the reset target of the template editor. */
import css from "../../../../templates/default/style.css?raw";
import footer from "../../../../templates/default/footer.liquid?raw";
import header from "../../../../templates/default/header.liquid?raw";
import html from "../../../../templates/default/template.liquid?raw";
import type { PdfTemplate } from "./render.ts";

export const DEFAULT_TEMPLATE: PdfTemplate = { html, css, header, footer };
