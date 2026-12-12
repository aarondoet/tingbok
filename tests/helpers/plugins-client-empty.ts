/**
 * The client entries of the bundled plugins, as the unit tests see them: none. The unit tests run in
 * Node and would render the plugins' components on the server, which no test can cover; the plugins'
 * components have component tests in the browser.
 */
export const clients: never[] = [];
