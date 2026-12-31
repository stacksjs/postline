/**
 * Shared web interaction baseline for Postline: hover, press, focus, and motion.
 *
 * Registered once as a Crosswind preflight in config/css.ts so the marketing
 * site, auth pages, public blog, and signed-in workspace share one timing token
 * and one set of zero-specificity defaults:
 *
 * 1. `:where()` keeps specificity at zero so any control with its own explicit
 *    transition, cursor, or focus ring wins without a specificity contest.
 * 2. Movement (lifts, presses, arrow nudges) uses individual `translate` and
 *    `scale` properties under `prefers-reduced-motion: no-preference`, never
 *    clobbering a layout `transform`. Under `reduce`, paint transitions remain
 *    while movement stops.
 * 3. Link helpers live in Crosswind shortcuts (`INTERACTION_SHORTCUTS`) so
 *    unlayered utilities outrank scoped marketing link resets cleanly.
 *
 * The token sits on `html`, not `:root`, so it never reads as a palette block.
 * Pin the stylesheet contract in tests/unit/interaction-css.test.ts and
 * measure live computed states in scripts/validate-interactions.ts.
 */

/** Interactive elements a pointer or keyboard user can activate. */
export const INTERACTIVE = 'a[href],button,summary,[role="button"],[role="tab"],input[type="submit"],input[type="button"],label[for]'

const DISABLED = ':where(button,a,[role="button"],input):is(:disabled,[aria-disabled="true"])'
const TRAILING_ARROW = '[class*="arrow-right"],[class*="arrow-up-right"]'

export const INTERACTION_CSS: string = `html{--t-interactive:150ms ease-in-out}
:where(${INTERACTIVE},label:has(>input[type="file"].sr-only)){transition-property:color,background-color,border-color,opacity,box-shadow,text-decoration-color,transform,translate,scale,filter;transition-duration:150ms;transition-timing-function:ease-in-out}
:where(${TRAILING_ARROW}){display:inline-block;transition:translate var(--t-interactive)}
:where(${INTERACTIVE},input,select,textarea,[data-focus-outline]):focus-visible,label:has(>input[type="file"].sr-only:focus-visible){outline:2px solid var(--focus-ring,var(--accent,currentColor));outline-offset:2px}
${DISABLED}{cursor:not-allowed}
${DISABLED}:is(:hover,:active){translate:none!important;scale:none!important;filter:none!important}
@media (prefers-reduced-motion:no-preference){:where(a,button,[role="button"]):hover>:where(${TRAILING_ARROW}):last-child{translate:2px 0}:where(button,summary,[role="button"],[role="tab"],a.ws-btn-sm,a.ws-btn-xs):active{translate:0 .5px;scale:.985}}
@media (prefers-reduced-motion:reduce){:where(${INTERACTIVE}){transition-property:color,background-color,border-color,opacity,box-shadow,text-decoration-color}}`

/**
 * Link flavours registered as Crosswind shortcuts in config/css.ts:
 *
 * - `link-underline`: 40% underline that fills to currentColor on hover
 * - `link-quiet`: underline eases in on hover with subtle ink dim
 * - `link-fade`: logos and wordmarks, quiet opacity dim without colour shift
 */
export const INTERACTION_SHORTCUTS: Record<string, string> = {
  'link-underline': '[text-decoration-line:underline] [text-decoration-thickness:1px] [text-underline-offset:4px] '
    + '[text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)] hover:[text-decoration-color:currentColor]',
  'link-quiet': '[text-decoration-line:underline] [text-decoration-thickness:1px] [text-underline-offset:4px] '
    + '[text-decoration-color:transparent] hover:[text-decoration-color:currentColor] hover:[opacity:0.85]',
  'link-fade': 'hover:[opacity:0.85]',
}
