// Host half of dsh-path-links.
//
// The feature is client-only: the browser half uses the official remote
// services for stat and native opening, and sidebarRight for previews.
// This empty Cordis plugin exists so the Loader can discover the package's
// dsh.client bundle and serve it to the web client.

export const name = 'dsh-path-links'

export function apply() {
  // Intentionally empty: no prompt section, tool, route, or state.
}
