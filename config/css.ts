import type { CssOptions } from '@stacksjs/ts-css/engine'
import { BLOG_FONT_SIZE_CLASS } from '../app/Support/Social/blog-markdown'
import { blogToolbarIcons } from '../resources/components/blog-toolbar-icons'

/**
 * Crosswind config — the single source of truth for Postline's design tokens
 * and for every rule a utility class cannot express.
 *
 * WHY EVERYTHING LIVES HERE
 *
 * `.stx` files must not contain a `<style>` block. Three mechanisms punish it:
 *
 *  1. It is invisible to the Crosswind extractor, which only reads `class=`
 *     attributes — so the CSS can never be deduped, purged or minified.
 *  2. The SPA router destroys every `<head>` style that is not
 *     `[data-crosswind]` on navigation, but the ENTRY page's server-rendered
 *     block carries no `data-stx-page` and is never removed. Two pages that
 *     each shipped a `:root` block therefore ended up with both live at once,
 *     fighting. Postline had exactly that: the app layout declared
 *     `--bg: #f3f3f1` and the marketing layout `--bg: #f4f4f2`.
 *  3. Tokens declared per-file drift. There were four blocks across four files.
 *
 * `preflights` CSS is prepended to the generated sheet, so it lands inside the
 * one `<style data-crosswind="generated">` tag the router treats as durable.
 *
 * ORDERING NOTE: because preflights come BEFORE the generated utilities, a
 * preflight rule that ties a utility on specificity loses to it. Status
 * colours are set on data attributes whose elements have no competing colour
 * utility. The marketing layout's hand-written `.font-mono`
 * was dropped rather than moved — crosswind's own defaults are already Geist /
 * Geist Mono, so it never did anything.
 *
 * `theme.extend.colors` MERGES on top of the defaults, so the built-in palette
 * (zinc/neutral/emerald/…) stays available.
 */

/**
 * POSTLINE — the identity, expressed as tokens.
 *
 * Neutral surfaces, near-black ink, and a primary button that is ink in the
 * light theme and paper in the dark one. The interface is chrome around other
 * people's content (posts, avatars, link cards, charts), so the palette stays
 * out of its way: nothing here competes with a network's own colours.
 *
 * `--brand` is the signal orange for the workspace frame, the mark and
 * accents. The work surfaces and primary actions stay neutral.
 */

/** Light theme. The default. */
const APP_LIGHT: string = `
  color-scheme: light;
  background: #fafafa;
  --bg: #fafafa;
  --panel: #ffffff;
  --panel-2: #f4f4f5;
  --panel-3: #ececef;
  --line: #e4e4e7;
  --ink: #0a0a0b;
  --body: #3f3f46;
  --muted: #67676f;
  --accent: #0a0a0b;
  --on-accent: #fafafa;
  --brand: #f0441e;
  --raised: #ffffff;
  --nav-active: rgba(232, 232, 230, 0.9);
  --hover: #fafafa;
  --line-strong: #d4d4d8;
  --field-line: #86868f;
  --workspace-shadow: rgb(24 31 42 / 0.08);
  --focus-ring: #2563eb;
  --accent-hover: #262626;
  --glass: rgba(255, 255, 255, 0.72);
  --glass-strong: rgba(255, 255, 255, 0.95);
  --glass-hover: rgba(255, 255, 255, 0.4);
  --focus: rgba(161, 161, 170, 0.5);
  --on-solid: #ffffff;
  --success: #047857;
  --success-soft: #ecfdf5;
  --success-line: #a7f3d0;
  --success-solid: #10b981;
  --warning: #92400e;
  --warning-soft: #fffbeb;
  --warning-line: #fde68a;
  --danger: #b91c1c;
  --danger-soft: #fef2f2;
  --danger-line: #fecaca;
  --danger-solid: #dc2626;
  --danger-solid-hover: #b91c1c;
  --info: #1d4ed8;
  --info-soft: #eff6ff;
  --info-line: #bfdbfe;
  --info-solid: #3b82f6;
  --note: #6d28d9;
  --note-soft: #f5f3ff;
  --note-line: #ede9fe;
  --net-x: #18181b;
  --net-mastodon: #4f46e5;
  --net-instagram: #db2777;
  --net-bluesky: #2563eb;
`

/** Dark theme: the same roles, inverted. */
const APP_DARK: string = `
  color-scheme: dark;
  background: #0b0b0d;
  --bg: #0b0b0d;
  --panel: #131316;
  --panel-2: #1a1a1e;
  --panel-3: #232329;
  --line: #2a2a30;
  --ink: #f4f4f5;
  --body: #d4d4d8;
  --muted: #a1a1aa;
  --accent: #f4f4f5;
  --on-accent: #0b0b0d;
  --brand: #ff6a45;
  --raised: #232329;
  --nav-active: rgba(63, 63, 70, 0.6);
  --hover: #26262a;
  --line-strong: #52525b;
  --field-line: #6e6e78;
  --workspace-shadow: rgb(0 0 0 / 0.40);
  --focus-ring: #60a5fa;
  --accent-hover: #d4d4d8;
  --glass: rgba(63, 63, 70, 0.72);
  --glass-strong: rgba(39, 39, 42, 0.95);
  --glass-hover: rgba(63, 63, 70, 0.55);
  --focus: rgba(161, 161, 170, 0.55);
  --on-solid: #ffffff;
  --success: #6ee7b7;
  --success-soft: #052e2b;
  --success-line: #0f766e;
  --success-solid: #10b981;
  --warning: #fcd34d;
  --warning-soft: #3a2a08;
  --warning-line: #78500a;
  --danger: #fca5a5;
  --danger-soft: #3a1414;
  --danger-line: #7f1d1d;
  --danger-solid: #dc2626;
  --danger-solid-hover: #b91c1c;
  --info: #93c5fd;
  --info-soft: #172554;
  --info-line: #1e3a8a;
  --info-solid: #3b82f6;
  --note: #c4b5fd;
  --note-soft: #251a47;
  --note-line: #3b2a6b;
  --net-x: #3f3f46;
  --net-mastodon: #4f46e5;
  --net-instagram: #db2777;
  --net-bluesky: #2563eb;
`

/**
 * The marketing site is light-locked: its product shots and illustrations are
 * drawn for a light page. It opts in with `class="marketing"` on the root
 * element, so `html.dark:not(.marketing)` leaves the `:root` light tokens in
 * place whatever theme the workspace remembers.
 */

/**
 * Two faces, declared once at `:root`.
 *
 * - sans  Geist, for everything that is read: headings, copy, controls.
 * - mono  Geist Mono, for what is typed or counted: shell commands, shortcut
 *         keys, eyebrows and numerals that should line up.
 *
 * `--font-display`, `--font-body` and `--font-label` are the roles the markup
 * and the rules below ask for. They resolve to those two faces, so a role can
 * be given a face of its own later without touching a template.
 */
const FACES: string = `
  --font-sans: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  --font-mono: 'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  --font-display: var(--font-sans);
  --font-body: var(--font-sans);
  --font-label: var(--font-mono);
`

// `.brand-mark` is the Postline mark drawn in CSS: a post on a line, making a
// P, on the ink tile. The percentages are `public/favicon.svg`'s shapes on its
// 64-unit grid, so the mark in the page and the one in the tab are the same
// drawing. It is CSS and not an image so the tile and stem follow the theme:
// in dark mode the tile is pale and the stem dark.
//
// `font-family` on `:root` sets every surface in the sans face. Without it the
// app shell fell back to the system font: only the marketing rules ever asked
// for Geist. It rides on the `:root` block that carries the tokens because the
// CSS engine drops a separate `html, body { … }` rule from this string, and
// `:root` outranks the reset's `html` selector. The note is here and not
// beside the rule because the engine also drops whatever follows a comment.
const TOKENS: string = `
:root { ${FACES} ${APP_LIGHT} --duration-fast: 120ms; --duration: 150ms; --duration-slow: 180ms; --ease-out: cubic-bezier(0.22, 1, 0.36, 1); font-family: var(--font-sans); }
.brand-mark { position: relative; display: inline-block; flex-shrink: 0; background: var(--ink); border-radius: 23.4%; }
.brand-mark::before { content: ''; position: absolute; left: 27.3%; top: 23.4%; width: 10.9%; height: 53.2%; border-radius: 999px; background: var(--bg); }
.brand-mark::after { content: ''; position: absolute; left: 40.2%; top: 23.4%; width: 32.8%; height: 32.8%; border-radius: 50%; background: var(--brand); }
html.dark:not(.marketing) { ${APP_DARK} }
html.dark:not(.marketing) body { color: var(--ink); }
`

/**
 * Motion (#152): three durations for everything that moves, and one guard.
 *
 * With reduced motion asked for, nothing moves but opacity: animations run a
 * single imperceptible frame (a spinner stands still), transitions keep only
 * their fade, the press-down nudge and view transitions are off, and smooth
 * scrolling jumps. It is one rule here instead of a guard in each stylesheet,
 * so a new animation is covered without anyone remembering to. !important
 * because utilities are unlayered and these preflights are not.
 */
const MOTION: string = `
::view-transition-old(root), ::view-transition-new(root) { animation-duration: var(--duration-slow); animation-timing-function: var(--ease-out); }
@media (prefers-reduced-motion: no-preference) {
  #stx-toast-container [data-stx-toast] { animation-duration: var(--duration-slow) !important; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-property: opacity !important;
    scroll-behavior: auto !important;
  }
  [class*="active:translate"]:active, [class*="active:scale"]:active, html:not(.marketing) :where(a, button, summary, [role="tab"], [role="button"]):active { transform: none !important; translate: none !important; scale: none !important; }
  ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }
}
`

const collapsedWorkspaceShell = ':is([data-postline-shell][data-sidebar-collapsed="true"], html.postline-sidebar-collapsed [data-postline-shell]:not([data-sidebar-collapsed]))'

const APP_SHELL: string = `
@property --postline-sidebar-width {
  syntax: '<length>';
  inherits: true;
  initial-value: 214px;
}

[data-postline-shell] {
  --postline-sidebar-width: 214px;
  --postline-frame: #131316;
  --postline-rail-ink: #fafafa;
  --postline-rail-muted: rgb(250 250 250 / 78%);
  --postline-rail-line: rgb(255 255 255 / 16%);
  --postline-rail-hover: rgb(255 255 255 / 10%);
  --postline-rail-selected: rgb(255 255 255 / 21%);
  --postline-chrome-band: calc(2 * var(--craft-window-buttons-y, var(--craft-window-controls-inset-y, 8px)) + var(--craft-window-buttons-height, var(--craft-window-controls-height, 16px)));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 100dvh;
  min-width: 20rem;
  font-family: var(--font-sans);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
  background: var(--bg);
  transition: --postline-sidebar-width var(--duration-slow) var(--ease-out);
}

${collapsedWorkspaceShell} { --postline-sidebar-width: 0px; }
[data-workspace-toolbar] { min-height: 44px; padding-inline: 12px; display: grid; position: sticky; top: 0; z-index: 20; gap: 0.5rem; grid-template-columns: minmax(0, 1fr) auto; align-items: center; flex-shrink: 0; background: var(--bg); }
[data-postline-mobile-nav] { display: grid; position: fixed; bottom: 0; inset-inline: 0; z-index: 50; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: center; padding-inline: 0.5rem; background: var(--panel); border-top: 1px solid var(--line); }
.ws-prof { display: flex; gap: 0.375rem; align-items: center; padding-inline: 0.375rem; min-height: 2.25rem; border-radius: 8px; }
.ws-prof:hover { background: var(--panel-2); }
.ws-prof-ava, .ws-c-trig { display: grid; place-items: center; }
.ws-prof-ava { flex-shrink: 0; width: 1.5rem; height: 1.5rem; font-weight: 600; font-size: 0.75rem; color: var(--body); background: var(--panel-3); border-radius: 9999px; }
.ws-prof-pop, .ws-c-pop { display: grid; position: absolute; right: 0; min-width: 10rem; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1); }
.ws-prof-pop { top: 100%; gap: 0.125rem; margin-top: 0.25rem; padding: 0.25rem; }
.ws-mnav-more { gap: 0.25rem; padding: 0; height: 3rem; width: 100%; color: var(--ink); font-size: 0.75rem; }
.ws-mnav-more:hover { background: var(--hover); }
.ws-mbadge { position: absolute; right: 0.25rem; top: 0.125rem; padding-inline: 0.25rem; min-width: 1rem; font-weight: 600; font-size: 0.75rem; text-align: center; color: var(--on-accent); background: var(--accent); border-radius: 9999px; }
[data-workspace-location] { max-width: min(32vw, 28rem); justify-self: center; }
[data-workspace-toolbar] :disabled { opacity: .45; }

html[data-craft-web-material="window"]:has([data-postline-shell]),
html[data-craft-web-material="window"] body:has([data-postline-shell]) {
  background: transparent;
}

[data-postline-sidebar] { color: var(--postline-rail-ink); display: none; overflow: hidden; flex-direction: column; min-height: 0; min-width: 0; user-select: none; }
[data-sidebar-window-inset] { height: 16px; }
[data-shell-native="true"] [data-sidebar-window-inset] {
  height: calc(var(--craft-window-buttons-y, var(--craft-window-controls-inset-y, 8px)) + var(--craft-window-buttons-height, var(--craft-window-controls-height, 16px)) + 12px);
}
[data-sidebar-group] { border-top: 1px solid var(--postline-rail-line); }
[data-sidebar-brand]:hover, .workspace-sidebar-link:hover { background: var(--postline-rail-hover); }
[data-sidebar-utility] { color: var(--postline-rail-muted); }
.workspace-sidebar-link[aria-current="page"] {
  background: var(--postline-rail-selected);
  color: var(--postline-rail-ink);
  font-weight: 600;
  box-shadow: inset 0 1px rgb(255 255 255 / 12%);
}
[data-postline-sidebar] .workspace-sidebar-link:focus-visible, [data-postline-sidebar] [data-sidebar-brand]:focus-visible {
  outline-color: var(--postline-rail-ink);
  outline-offset: -2px;
}
.workspace-sidebar-tile {
  background: linear-gradient(155deg, var(--brand), color-mix(in srgb, var(--brand) 48%, var(--postline-frame)));
  box-shadow: inset 0 1px rgb(255 255 255 / 34%), 0 2px 6px rgb(0 0 0 / 22%);
}
.workspace-sidebar-tile > .i-f7-square-pencil, .stx-settings-tile > .i-f7-square-pencil-fill { transform: translate(0.5px, -0.5px); }
.workspace-sidebar-tile > .i-f7-dot-radiowaves-left-right, .workspace-sidebar-tile > .i-f7-bubble-left-bubble-right, .stx-settings-tile > .i-f7-sparkles { transform: translateY(-0.5px); }
.workspace-sidebar-utility-icon > .i-f7-paperplane, .stx-settings-tile > .i-f7-paperplane-fill { transform: translate(-0.5px, 0.5px); }
[data-postline-sidebar] .workspace-unread-badge, .workspace-sidebar-key { background: var(--postline-rail-hover); }
.workspace-sidebar-key { opacity: 0; color: var(--postline-rail-muted); transition: opacity var(--duration) ease-in-out; }
.workspace-sidebar-link:hover .workspace-sidebar-key, .workspace-sidebar-link:focus-visible .workspace-sidebar-key { opacity: 1; }
[data-workspace-profile] summary .i-hugeicons-arrow-down-01 { transition: transform var(--duration) ease-in-out; }
[data-workspace-profile][open] summary .i-hugeicons-arrow-down-01 { transform: rotate(180deg); }
html[data-craft-window-active="false"] .workspace-sidebar-tile { filter: saturate(.45); }

@media (min-width: 1024px) {
  [data-postline-shell] {
    --postline-frame-inset: 8px;
    --postline-frame-top: color-mix(in srgb, var(--brand) 60%, var(--postline-frame));
    --postline-frame-middle: color-mix(in srgb, var(--brand) 35%, var(--postline-frame));
    overflow: hidden;
    grid-template-columns: var(--postline-sidebar-width) minmax(0, 1fr);
    height: 100dvh;
    background: linear-gradient(150deg, var(--postline-frame-top), var(--postline-frame-middle) 58%, var(--postline-frame));
  }
  [data-postline-sidebar] { display: flex; }
  .ws-prof { min-height: 2rem; }
  [data-postline-mobile-nav] { display: none; }

  html[data-craft-web-material="window"] [data-postline-shell] {
    background: linear-gradient(150deg,
      color-mix(in srgb, var(--postline-frame-top) 92%, transparent),
      color-mix(in srgb, var(--postline-frame-middle) 94%, transparent) 58%,
      color-mix(in srgb, var(--postline-frame) 95%, transparent));
  }

  [data-postline-workspace] {
    margin: var(--postline-frame-inset);
    margin-left: 0;
    overflow: hidden;
    border-radius: 14px;
    box-shadow: 0 0 0 1px var(--workspace-shadow), 0 6px 30px rgb(0 0 0 / 22%);
  }

  [data-workspace-toolbar] { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); min-height: 38px; padding-inline: 8px 12px; }
  [data-shell-native="true"] [data-workspace-toolbar] {
    min-height: max(38px, calc(var(--postline-chrome-band) - 2 * var(--postline-frame-inset)));
  }

  ${collapsedWorkspaceShell} { --postline-frame-inset: 0px; }
  ${collapsedWorkspaceShell} [data-postline-workspace] { border-radius: 0; box-shadow: none; }
  ${collapsedWorkspaceShell} [data-postline-sidebar] { visibility: hidden; }
}

${collapsedWorkspaceShell}[data-shell-native="true"] [data-workspace-toolbar] {
  padding-inline-start: calc(var(--craft-window-controls-width, 76px) + 8px);
}

@media (max-width: 1023px) {
  [data-postline-shell] {
    --postline-bottom-nav-height: calc(3.75rem + env(safe-area-inset-bottom, 0px));
  }

  [data-postline-workspace] { padding-bottom: var(--postline-bottom-nav-height); }
  [data-workspace-location] { max-width: 100%; justify-self: start; }
  [data-shell-native="true"] [data-workspace-toolbar] {
    padding-inline-start: calc(var(--craft-window-controls-width, 76px) + 8px);
  }

  [data-postline-mobile-nav] {
    height: var(--postline-bottom-nav-height);
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }

  [data-postline-shell] + #stx-toast-container {
    box-sizing: border-box;
    margin-bottom: var(--postline-bottom-nav-height);
    padding-inline: 0.75rem;
  }

}

[data-postline-mobile-menu], [data-command-dialog] {
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1);
}
[data-postline-mobile-menu] {
  position: fixed;
  inset: auto 0 0;
  margin: 0;
  width: 100%;
  max-width: 100%;
  max-height: calc(100dvh - 1rem);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  border-radius: 14px 14px 0 0;
}

[data-command-dialog] { width: min(36rem, calc(100% - 2rem)); overflow: hidden; border-radius: 14px; }
[data-composer-preview-page] { overflow: clip; min-height: calc(100dvh - 5.5rem); }
[data-network-preview] { margin-inline: auto; }
[data-network-preview="blog"] { max-width: 64rem; }
[data-network-preview="blog"] .prose, [data-preview-editorial-empty] { font-size: 1.125rem; line-height: 1.72; }
[data-preview-thread-line] { width: 2px; flex: 1; min-height: 1rem; background: var(--line-strong); }
[data-postline-mobile-menu]::backdrop, [data-channel-confirmation]::backdrop, [data-command-dialog]::backdrop { background: rgb(15 23 42 / 48%); }

/* A focus ring every control shows, at 3:1 against the panels (#142). The
   writing surfaces with no border of their own opt in with data-focus-outline. */
html:not(.marketing) :is(a, button, summary, [role='button'], [role='tab'], [data-focus-outline]):focus-visible,
[data-postline-app] label:has(> input[type='file'].sr-only:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

[data-postline-app] input::placeholder, [data-postline-app] textarea::placeholder { color: var(--muted); }

`

/** Shared product UI rhythm: one radius scale, one surface language, and compact pages. */
const APP_UI: string = `
[data-postline-router] { width: 100%; }

[data-postline-page] {
  width: min(100%, 96rem);
  margin-inline: auto;
}

[data-workspace-page-header] {
  padding: 5px 2px 7px;
}

[data-workspace-page-header] h1 {
  font-family: var(--font-display);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.15;
}

html:not(.marketing) :where(a, button, summary, [role="tab"], [role="button"], label:has(> input[type="file"].sr-only)) {
  transition-property: color, background-color, border-color, opacity, box-shadow, transform;
  transition-duration: var(--duration);
  transition-timing-function: ease-in-out;
}

html:not(.marketing) :where(button, summary, [role="tab"], [role="button"], a.ws-btn-sm, a.ws-btn-xs):active:not(:disabled):not([aria-disabled="true"]) { transform: translateY(0.5px) scale(0.985); }

html:not(.marketing) a.underline:hover { opacity: 0.78; }

button:not(:disabled), summary { cursor: pointer !important; }
[data-postline-page] input, [data-postline-page] textarea, [data-postline-page] select { border-radius: 10px; }
[data-postline-shell] select { appearance: none; align-items: center; padding-right: 2rem !important; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%); background-position: calc(100% - 14px) 50%, calc(100% - 9px) 50%; background-size: 5px 5px; background-repeat: no-repeat; }
[data-postline-shell] select::picker-icon { display: none; }
[data-workspace-profile] summary, .ws-fold > summary { list-style: none; }
.ws-fold > summary { display: flex; align-items: center; justify-content: space-between; }
.ws-fold > summary:hover { color: var(--ink); }
[data-workspace-profile] summary::-webkit-details-marker, .ws-fold > summary::-webkit-details-marker { display: none; }
.ws-fold > summary::after, .ws-fold-btn::after { content: ''; flex-shrink: 0; width: 6px; height: 6px; border: solid var(--muted); border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform var(--duration) ease-in-out, border-color var(--duration) ease-in-out; }
.ws-fold > summary:hover::after, .ws-fold-btn:hover::after { border-color: var(--ink); }
.ws-fold[open] > summary::after, .ws-fold-btn[aria-expanded="true"]::after { transform: rotate(45deg); }
.ws-fold-btn[aria-expanded="true"] { border-bottom: 1px solid var(--line); }

.ws-panel { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; }
.ws-panel, .ws-seg-btn[aria-pressed="true"] { box-shadow: 0 1px 2px rgb(24 24 27 / 0.035), 0 8px 24px rgb(24 24 27 / 0.025); }
.ws-field { padding-inline: 0.75rem; height: 2.25rem; color: var(--ink); font-size: 0.875rem; background: var(--bg); border: 1px solid var(--field-line); outline: none; border-radius: 10px; transition: border-color var(--duration) ease-in-out, box-shadow var(--duration) ease-in-out; }
.ws-field:focus { box-shadow: 0 0 0 2px var(--focus); }
.ws-seg { display: inline-flex; padding: 2px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; }
.ws-seg-btn { padding: 0.25rem 0.625rem; font-weight: 600; font-size: 0.75rem; color: var(--muted); border-radius: 8px; }
.ws-seg-btn:hover:not(:disabled), .ws-seg-btn[aria-pressed="true"] { color: var(--ink); }
.ws-seg-btn[aria-pressed="true"] { background: var(--panel); }
.ws-seg-btn:disabled, .ws-btn-sm:disabled, .ws-btn-xs:disabled { opacity: 0.5; }
.ws-btn-sm, .ws-btn-xs { display: inline-flex; align-items: center; justify-content: center; font-weight: 600; border-radius: 8px; }
.ws-btn-sm:disabled, .ws-btn-xs:disabled { cursor: not-allowed; pointer-events: none; }
.ws-btn-sm { gap: 0.375rem; padding: 0.375rem 0.75rem; font-size: 0.875rem; }
.ws-btn-xs { gap: 0.25rem; padding: 0.375rem 0.625rem; font-size: 0.75rem; }


@media (max-width: 639px) {
  [data-postline-page] { gap: 12px; }
  [data-workspace-page-header] { padding: 2px 1px 5px; }
  [data-workspace-page-header] h1 { font-size: 21px; }
  [data-ch-bar], .stx-settings-list:not([hidden]) { overflow-x: auto; scrollbar-width: none; }
  [data-ch-bar] { flex-wrap: nowrap !important; }
  [data-provider-toggle] { flex-shrink: 0; white-space: nowrap; }
  .ws-c-foot .ws-btn-sm { padding: 6px 8px; }
  [data-stx-settings], .stx-settings-nav, .stx-settings-body { overflow: visible !important; }
  [data-stx-settings] { flex-direction: column; height: auto !important; min-height: 100dvh; }
  .stx-settings-sidebar { width: 100% !important; box-shadow: inset 0 -1px 0 var(--stx-mac-separator) !important; }
  .stx-settings-sidebar-top { min-height: 0 !important; padding: 10px 56px 6px 12px !important; }
  .stx-settings-nav { padding: 0 12px 8px !important; }
  .stx-settings-list:not([hidden]) { display: flex !important; gap: 4px; padding-top: 6px; }
  .stx-settings-group, .stx-settings-list > div:not([hidden]) { display: contents !important; margin-top: 0 !important; }
  .stx-settings-item { width: auto !important; padding: 0 10px !important; }
  .stx-settings-toolbar { height: 44px !important; padding: 0 12px !important; }
  .stx-settings-body { padding: 10px 14px 28px !important; }
}
`

/**
 * Queue status colours, keyed off data attributes.
 *
 * Bound with `:data-status` rather than `:class` on purpose: the extractor only
 * pulls single-quoted literals out of a `:class` value, so a computed class
 * string generates no utilities at all and would need a hand-maintained
 * safelist. A data attribute sidesteps that entirely.
 *
 * Verified free of specificity ties: none of these elements carries a competing
 * colour utility in its `class` attribute.
 */
const QUEUE_STATUS: string = `
/* Queue tabs and per-network chips (#168). */
[data-queue-tab] { display: inline-flex; gap: 0.375rem; align-items: center; padding: 0.375rem 0.75rem; min-height: 2rem; font-weight: 500; font-size: 0.875rem; border-radius: 8px; color: var(--muted); }
[data-queue-tab]:hover:not(:disabled) { color: var(--ink); background: var(--panel-2); }
[data-queue-tab][aria-selected="true"] { color: var(--ink); background: var(--panel-3); }
[data-queue-tab] [data-queue-tab-count] { background: var(--panel-3); color: var(--muted); }
[data-queue-tab][data-tone="danger"] [data-queue-tab-count] { background: var(--danger-soft); color: var(--danger); }
[data-target-chip] { color: var(--body); border-color: var(--line); background: var(--panel-2); }
[data-target-chip] [data-target-dot] { background: var(--line-strong); }
[data-target-chip][data-state="sent"] [data-target-dot] { background: var(--success); }
[data-target-chip][data-state="failed"] { color: var(--danger); border-color: var(--danger-line); background: var(--danger-soft); }
[data-target-chip][data-state="failed"] [data-target-dot] { background: var(--danger); }

[data-cal-dot] { background: var(--muted); }
[data-cal-dot][data-status="published"] { background: var(--success); }
[data-cal-dot][data-status="failed"] { background: var(--danger); }
[data-cal-dot][data-status="scheduled"] { background: var(--info); }

[data-cal-cell] { background: var(--panel); }
[data-cal-cell][data-blank="true"] { background: var(--panel-2); }
[data-cal-cell][data-today="true"] { background: var(--info-soft); }
[data-cal-day] { color: var(--muted); }
[data-cal-cell][data-today="true"] [data-cal-day] { color: var(--info); }
`

/**
 * Composer provider chips.
 *
 * Bound with `:data-selected` / `:data-over` / `:disabled` rather than a
 * computed `:class`, for the same reason as the queue pills: the extractor only
 * reads single-quoted literals out of a `:class` value, so a class string built
 * in the browser generates no utilities and would need a hand-maintained
 * safelist. Driving it from attributes deletes that safelist entirely.
 *
 * Checked for specificity ties against the chip's own static classes — those
 * are layout and typography only, so nothing here competes with a utility.
 */
const COMPOSER_CHIPS: string = `
[data-provider-toggle] { border-color: var(--line); background: var(--panel-2); color: var(--muted); }
[data-provider-toggle]:not([disabled]):not([data-selected="true"]):hover { border-color: var(--line-strong); background: var(--raised); color: var(--ink); }
[data-provider-toggle][data-selected="true"] { border-color: var(--accent); }
[data-provider-toggle][data-selected="true"]:not([disabled]):hover { border-color: var(--accent-hover); }
[data-provider-toggle][disabled] { cursor: not-allowed; }

[data-provider-toggle] [data-provider-dot] { background: var(--line-strong); }
[data-provider-toggle][data-selected="true"] [data-provider-dot] { background: var(--success-solid); }
[data-provider-toggle][data-over="true"] [data-provider-dot] { background: var(--danger-solid); }

[data-preview-count-ring] {
  border-radius: 50%;
  background: conic-gradient(currentColor var(--preview-progress, 0%), var(--line) 0);
  mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1.5px));
}
${Array.from({ length: 10 }, (_, index) => {
  const percent = (index + 1) * 10
  return `[data-preview-count-ring="${percent}"] { --preview-progress: ${percent}%; }`
}).join('\n')}
.ws-c-conn { display: inline-flex; gap: 0.375rem; align-items: center; padding: 0 0.625rem; min-height: 1.75rem; font-weight: 600; font-size: 0.75rem; border: 1px solid; border-radius: 10px; }
a.ws-c-conn:hover { background: var(--raised); }
.ws-c-title, .ws-c-body, .wysiwyg-surface { width: 100%; color: var(--ink); background: none; border: 0; outline: none; border-radius: 6px; }
.ws-c-title { margin-bottom: 0.5rem; padding: 0.375rem 0.75rem; font-weight: 600; font-size: 1.5rem; line-height: 1.375; }
.ws-c-body, .wysiwyg-surface { padding: 0.5rem 0.75rem; min-height: 9rem; line-height: 1.625; }
.ws-c-body { font-size: 1.25rem; resize: none; }
.ws-c-post { gap: 0.5rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--line); }
.ws-c-post:last-child { padding-bottom: 0; border-bottom: 0; }
[data-provider-toggle][data-selected="true"], .ws-c-seg[aria-pressed="true"], .wysiwyg-toolbar .wysiwyg-toolbar-btn.is-active, .wysiwyg-popover .wysiwyg-popover-btn--primary { color: var(--on-accent); background: var(--accent); }
[data-provider-toggle][data-selected="true"]:not([disabled]):hover, .workspace-toolbar-secondary[aria-pressed="true"]:hover, .ws-c-seg[aria-pressed="true"]:hover, .wysiwyg-toolbar .wysiwyg-toolbar-btn.is-active:hover { color: var(--on-accent); background: var(--accent-hover); }
.ws-c-foot { display: flex; flex-direction: column; gap: 0.75rem; align-items: stretch; justify-content: space-between; padding: 0.75rem; border-top: 1px solid var(--line); }
@media (min-width: 640px) { .ws-c-foot { flex-direction: row; align-items: center; } }
.ws-c-pub { min-height: 2.25rem; border-radius: 10px 0 0 10px !important; box-shadow: none !important; }
.ws-c-trig { width: 2.25rem; height: 2.25rem; list-style: none; border-radius: 0 10px 10px 0; }
.ws-c-trig:hover { background: var(--accent-hover); }
.ws-c-pop { bottom: 100%; z-index: 30; gap: 0.25rem; margin-bottom: 0.25rem; padding: 0.375rem; color: var(--ink); font-size: 13px; }
`

/**
 * Markdown a writer can make, as a published post and the composer's preview
 * show it. Both render the body into a `prose` block, and ts-css has no
 * `prose` utility: its reset leaves headings at body size, lists without
 * markers, links looking like text and paragraphs with no space between them.
 *
 * The long-form editor's surface (`.wysiwyg-surface`) shares the rules,
 * so a heading in the composer is the heading a reader gets.
 *
 * A link is underlined because `--accent` is the text colour, so colour alone
 * would not mark it. Headings take the heaviest weight in the type scale (600).
 * Every colour is a token, so dark mode follows. No comments inside the string:
 * the engine drops whatever follows one.
 */
const PROSE: string = `
.prose > :first-child, .wysiwyg-surface > :first-child { margin-top: 0; }
.prose > :last-child, .wysiwyg-surface > :last-child { margin-bottom: 0; }
.prose p, .wysiwyg-surface p { margin: 0 0 0.85em; }
.prose h1, .prose h2, .prose h3, .prose h4, .wysiwyg-surface h1, .wysiwyg-surface h2, .wysiwyg-surface h3, .wysiwyg-surface h4 { margin: 1.4em 0 0.45em; font-family: var(--font-display); font-weight: 600; line-height: 1.2; color: var(--ink); }
.prose h1, .wysiwyg-surface h1 { font-size: 1.6em; }
.prose h2, .wysiwyg-surface h2 { font-size: 1.35em; }
.prose h3, .wysiwyg-surface h3 { font-size: 1.15em; }
.prose h4, .wysiwyg-surface h4 { font-size: 1em; }
.prose blockquote, .wysiwyg-surface blockquote { margin: 1.2em 0; padding-left: 0.9em; border-left: 3px solid var(--line-strong); color: var(--muted); }
.prose ul, .prose ol, .wysiwyg-surface ul, .wysiwyg-surface ol { margin: 0 0 0.85em; padding-left: 1.4em; }
.prose ul, .wysiwyg-surface ul { list-style: disc; }
.prose ol, .wysiwyg-surface ol { list-style: decimal; }
.prose li, .wysiwyg-surface li { margin: 0 0 0.3em; }
.prose li > ul, .prose li > ol, .wysiwyg-surface li > ul, .wysiwyg-surface li > ol { margin: 0.3em 0 0; }
.prose a, .wysiwyg-surface a { color: inherit; text-decoration: underline; text-underline-offset: 0.18em; transition: opacity var(--duration) ease-in-out; }
.prose a:hover, .wysiwyg-surface a:hover { opacity: 0.78; }
.prose strong, .wysiwyg-surface strong { font-weight: 600; }
.prose code, .wysiwyg-surface code { padding: 0.08em 0.28em; font-family: var(--font-mono); font-size: 0.86em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.25rem; }
.prose pre, .wysiwyg-surface pre { margin: 0 0 0.85em; padding: 0.75em 1em; overflow-x: auto; font-family: var(--font-mono); font-size: 0.9em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.5rem; }
.prose pre code, .wysiwyg-surface pre code { padding: 0; font-size: inherit; background: none; border: 0; }
.prose hr, .wysiwyg-surface hr { margin: 1.6em 0; border: 0; border-top: 1px solid var(--line); }
.prose img, .wysiwyg-surface img { max-width: 100%; height: auto; border-radius: 0.5rem; }
`

/**
 * The long-form editor's chrome, in the app's tokens. Powered by
 * ts-wysiwyg in static toolbar mode above the writing surface.
 */
const RICHTEXT: string = `
.wysiwyg-popover input, .wysiwyg-popover button { height: 1.75rem; padding: 0 0.375rem; font-size: 0.75rem; color: var(--ink); background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.375rem; }
.wysiwyg-root [hidden] { display: none !important; }
.wysiwyg-toolbar { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; margin-bottom: 0.625rem; padding: 0.25rem; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.625rem; user-select: none; }
.wysiwyg-toolbar .wysiwyg-toolbar-btn { display: inline-flex; align-items: center; justify-content: center; min-width: 2rem; min-height: 2rem; padding: 0 0.5rem; color: var(--muted); background: transparent; border: 0; border-radius: 0.4375rem; }
.wysiwyg-toolbar .wysiwyg-toolbar-btn:hover { color: var(--ink); background: var(--panel-3); }
.wysiwyg-surface.is-empty::before { position: absolute; top: 0.5rem; left: 0.75rem; content: attr(data-placeholder); color: var(--muted); white-space: pre; pointer-events: none; }
${Object.entries(BLOG_FONT_SIZE_CLASS).map(([size, cls]) => `[data-font-size="${size}"], .prose .${cls} { font-size: ${size}px; }`).join('\n')}
[data-font-family="serif"], .font-blog-serif { font-family: Charter, Cambria, Georgia, serif; }
[data-font-family="georgia"], .font-blog-georgia { font-family: Georgia, serif; }
[data-font-family="palatino"], .font-blog-palatino { font-family: 'Iowan Old Style', Palatino, serif; }
[data-font-family="mono"], .font-blog-mono { font-family: var(--font-mono); }
`

/**
 * The tone of the message under the automatic deletion settings. The rest of
 * the Settings window is stx's SettingsWindow and brings its own styles.
 */
const SETTINGS_STATUS: string = `
[data-postline-page="settings"] { width: 100%; max-width: none; }
[data-retention-message] { color: var(--muted); }
[data-retention-message][data-tone="success"] { color: var(--success); }
[data-retention-message][data-tone="error"] { color: var(--danger); }
.stx-settings-tile > span, .stx-settings-search-glyph { width: 14px !important; height: 14px !important; }
.stx-settings-history { width: 75px !important; }
.stx-settings-history-button > span { width: 16px !important; height: 16px !important; }
[data-stx-settings]:has([data-settings-pane="channels"]:not([hidden])) { --stx-settings-content-width: 56rem !important; }
[data-postline-app] label.stx-mac-button:has(> input[type='file'].sr-only:focus-visible) { outline: 2px solid var(--focus-ring) !important; outline-offset: 2px !important; }
.stx-settings-hero-tile:has(> .brand-mark) { background: none !important; border-radius: 23.4% !important; box-shadow: 0 1px 3px rgb(0 0 0 / 0.16) !important; }
.stx-settings-hero-tile > .brand-mark { width: 100% !important; height: 100% !important; }
`

// The marketing site's own rules live in resources/assets/styles/marketing.css,
// linked from the marketing layout, so the workspace does not download them.

export default {
  // STX 0.2.1099 (#2369) merges all `content` globs globally across every
  // `stx-css-group` and standalone page; keep `content` scoped to unrendered
  // dynamic routes until stacksjs/stx#2381 isolates content scans per group.
  content: [
    './resources/views/blog/[slug].stx',
  ],

  safelist: Object.values(blogToolbarIcons),

  shortcuts: {
    'workspace-toolbar-button': 'inline-flex items-center justify-center font-semibold rounded-control transition duration-150 ease-in-out disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none',
    'workspace-toolbar-ghost': 'hover:bg-panel-3 text-fg-strong',
    'workspace-toolbar-primary': 'bg-accent-solid hover:bg-accent-solid-hover text-accent-ink shadow-md hover:shadow-lg',
    'workspace-toolbar-secondary': 'bg-surface-sunken hover:bg-surface-sunken-hover hover:text-ink text-fg',
    'workspace-toolbar-outline': 'border-2 border-accent text-accent hover:bg-accent-soft',
    'workspace-toolbar-danger': 'bg-danger-solid hover:bg-danger-solid-hover text-danger-ink shadow-md hover:shadow-lg',
    'workspace-list-button': 'grid gap-2 p-3 w-full text-left aria-[current=true]:bg-panel-2 data-[unread=true]:bg-info-soft hover:bg-panel-2 transition-colors duration-150 ease-in-out',
    'workspace-command-button': 'flex gap-2 items-center justify-between px-3 py-2 min-h-10 w-full text-left text-body text-ui aria-selected:text-ink aria-selected:bg-nav-active hover:bg-panel-2 transition-colors duration-150 ease-in-out rounded-lg',
    'workspace-link-button': 'text-info underline hover:opacity-80 transition-opacity duration-150 ease-in-out focus-visible:ring-2 focus-visible:ring-info',
    'workspace-channel-button': 'inline-flex gap-1.5 items-center px-2.5 min-h-8 font-semibold text-xs border rounded-xl transition duration-150 ease-in-out',
    'workspace-sidebar-link': 'flex gap-2.5 items-center px-2 min-h-10 font-medium text-ui rounded-xl transition-colors duration-150 ease-in-out',
    'workspace-mobile-link': 'grid relative justify-items-center content-center gap-0.5 mx-0.5 px-1 h-12 font-semibold text-muted hover:text-ink hover:bg-panel-2 text-xs rounded-xl transition-colors duration-150 ease-in-out aria-[current=page]:text-ink aria-[current=page]:bg-nav-active',
    'workspace-more-link': 'flex gap-2 items-center px-3 min-h-11 min-w-0 aria-[current=page]:text-ink font-medium text-body hover:text-ink text-ui aria-[current=page]:bg-nav-active hover:bg-panel-2 transition-colors duration-150 ease-in-out rounded-xl',
    'workspace-unread-badge': 'px-1.5 min-w-5 font-semibold text-center text-xs rounded-full',
    'workspace-nav-label': 'flex-1 truncate',
    'workspace-sidebar-tile': 'grid place-items-center shrink-0 size-7 rounded-lg',
    'workspace-sidebar-utility-icon': 'grid place-items-center shrink-0 w-7',
    'workspace-sidebar-key': 'px-1.5 min-w-5 font-mono text-center text-xs rounded-md',
  },

  theme: {
    extend: {
      // `font-sans` and `font-mono` have to mean the same faces as the tokens.
      // The shell's root element carries `font-sans`, and with the engine's
      // default that utility set the whole app in the system font whatever
      // `:root` said.
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      // The type scale is 12, 13, 14, 16, 20, 24. Five of those are the
      // engine's own names (xs, sm, base, xl, 2xl); 13 is the size of
      // interface text (rows, buttons, fields) and gets the one name added
      // here. No view uses a bracketed pixel size: tests/unit/type-scale.test.ts
      // fails if one comes back.
      //
      // Weights: 400 for reading text, 500 (`font-medium`) for labels and
      // controls, 600 (`font-semibold`) for headings and emphasis. Nothing is
      // set in 700.
      fontSize: {
        ui: ['13px', { lineHeight: '1.4' }],
      },
      // One radius and shadow scale for every surface (#143). These used to be
      // redefined under [data-postline-page] only, so `rounded-xl` was 10px
      // in a view and 12px in the sidebar, the sign-in page and a toast.
      borderRadius: {
        'lg': '8px',
        'xl': '10px',
        '2xl': '14px',
      },
      boxShadow: {
        sm: '0 1px 2px rgb(24 24 27 / 0.035), 0 8px 24px rgb(24 24 27 / 0.025)',
      },
      colors: {
        // Surfaces
        'bg': 'var(--bg)', // page background
        'panel': 'var(--panel)', // card / raised surface
        'panel-2': 'var(--panel-2)', // subtle inset surface
        'panel-3': 'var(--panel-3)', // input / code surface
        // Lines
        'line': 'var(--line)', // borders / dividers
        // Text
        'ink': 'var(--ink)', // primary text + headings
        'body': 'var(--body)', // body copy
        'muted': 'var(--muted)', // secondary / meta text
        // Accent (primary buttons — inverts in dark)
        'accent': 'var(--accent)',
        'on-accent': 'var(--on-accent)',
        // Everything below has a light and a dark value in APP_LIGHT and
        // APP_DARK. Views use these names and never a palette colour
        // (tests/unit/colour-tokens.test.ts): a palette colour has one value,
        // so it needed an override layer to survive dark mode.
        //
        // raised/hover/glass: surfaces above the page. line-strong: a border
        // under the pointer. focus: the focus ring. on-solid: text on a solid
        // status or network colour.
        // success, warning, danger, info, note: the text colour; -soft is its
        // tinted background, -line its border, -solid a filled dot or button.
        // net-*: a network's own colour, for avatars.
        'raised': 'var(--raised)',
        'nav-active': 'var(--nav-active)',
        'hover': 'var(--hover)',
        'line-strong': 'var(--line-strong)',
        // Input borders and the focus ring, at 3:1 against the panels (#142).
        'field-line': 'var(--field-line)',
        'focus-ring': 'var(--focus-ring)',
        'accent-hover': 'var(--accent-hover)',
        'glass': 'var(--glass)',
        'glass-strong': 'var(--glass-strong)',
        'glass-hover': 'var(--glass-hover)',
        'focus': 'var(--focus)',
        'on-solid': 'var(--on-solid)',
        'success': 'var(--success)',
        'success-soft': 'var(--success-soft)',
        'success-line': 'var(--success-line)',
        'success-solid': 'var(--success-solid)',
        'warning': 'var(--warning)',
        'warning-soft': 'var(--warning-soft)',
        'warning-line': 'var(--warning-line)',
        'danger': 'var(--danger)',
        'danger-soft': 'var(--danger-soft)',
        'danger-line': 'var(--danger-line)',
        'danger-solid': 'var(--danger-solid)',
        'danger-solid-hover': 'var(--danger-solid-hover)',
        'info': 'var(--info)',
        'info-soft': 'var(--info-soft)',
        'info-line': 'var(--info-line)',
        'info-solid': 'var(--info-solid)',
        'note': 'var(--note)',
        'note-soft': 'var(--note-soft)',
        'note-line': 'var(--note-line)',
        'net-x': 'var(--net-x)',
        'net-mastodon': 'var(--net-mastodon)',
        'net-instagram': 'var(--net-instagram)',
        'net-bluesky': 'var(--net-bluesky)',
        // STX controls use these names for the same semantic roles.
        'accent-solid': 'var(--accent)',
        'accent-solid-hover': 'var(--accent-hover)',
        'accent-ink': 'var(--on-accent)',
        'danger-ink': 'var(--on-solid)',
        'surface-sunken': 'var(--panel-2)',
        'surface-sunken-hover': 'var(--panel-3)',
        'surface-hover': 'var(--hover)',
        'fg': 'var(--body)',
        'fg-strong': 'var(--ink)',
      },
    },
  },

  preflights: [
    // STX includes the ts-css base reset before these application preflights.
    { getCSS: (): string => TOKENS },
    { getCSS: (): string => MOTION },
    { getCSS: (): string => APP_SHELL },
    { getCSS: (): string => APP_UI },
    { getCSS: (): string => QUEUE_STATUS },
    { getCSS: (): string => SETTINGS_STATUS },
    { getCSS: (): string => COMPOSER_CHIPS },
    { getCSS: (): string => PROSE },
    { getCSS: (): string => RICHTEXT },
  ],
} satisfies CssOptions
