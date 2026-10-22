/**
 * Rich-text editing for long-form posts, on ts-medium-editor.
 *
 * The composer's textarea stays the source of truth. Around twenty places read
 * `textarea.value` — character counting, per-network variants, thread mode,
 * drafts, the publish payload — and rewriting all of them to read from a
 * contenteditable would be a large change with a lot of ways to be subtly
 * wrong.
 *
 * So the editor is a *view* over the textarea rather than a replacement for
 * it. It mounts alongside, and every change is serialized back to Markdown
 * with `toMarkdown` and written into the textarea, which then dispatches its
 * normal `input` event. Every existing consumer keeps working, unmodified, and
 * the stored body stays the Markdown the blog and the newsletter already
 * expect.
 *
 * Only long-form gets it. A 300-character Bluesky post does not want a
 * formatting toolbar, and the Markdown a rich editor emits would be published
 * literally by networks that do not render it.
 *
 * Because the textarea is the source of truth, every control offered here has
 * to survive `toMarkdown`. Underline and strikethrough do not — Markdown has
 * no syntax for them, so the tag is dropped on the next serialization and the
 * writer's formatting disappears a keystroke later. Both are therefore left
 * out of the toolbar and the shortcut set, even though the editor supports
 * them, in preference to offering a button that quietly loses work.
 */

import type { InlineShortcut } from 'ts-medium-editor'
import { isEmptyHtml, toMarkdown } from 'ts-medium-editor'
import { mountMediumEditor } from 'ts-medium-editor/stx'
import { markdownToHtml } from './markdown'

/**
 * The toolbar, in order. Every one of these round-trips through `toMarkdown`;
 * `underline` and `strikethrough` are deliberately absent, see the module
 * comment.
 *
 * `name` has to match the built-in action, since the toolbar writes it to
 * `data-action` and dispatches on it. Only the label changes — the package's
 * own are glyphs (a literal `B`, an emoji chain for the link, two curly quotes
 * for blockquote), which read as placeholder text beside a UI of drawn icons.
 */
const TOOLBAR_ACTIONS: [name: string, aria: string][] = [
  ['bold', 'Bold'],
  ['italic', 'Italic'],
  ['anchor', 'Link'],
  ['h2', 'Heading'],
  ['h3', 'Subheading'],
  ['quote', 'Quote'],
  ['unorderedlist', 'Bulleted list'],
  ['orderedlist', 'Numbered list'],
  ['pre', 'Code block'],
  ['removeFormat', 'Clear formatting'],
]

/**
 * Build the toolbar config, taking each button's icon from the template the
 * composer renders.
 *
 * The icons cannot be written here. Crosswind extracts classes from the stx
 * templates only — `resources/assets/scripts/**` is listed in its `content`
 * globs but is not scanned — so an `i-hugeicons-*` in this file produces a
 * correct class at runtime with no rule behind it, and the button renders as
 * an empty 16px box. Verified by putting the same class in both places: from
 * the template it generates, from here it never does.
 *
 * A missing container is not worth failing over. The buttons fall back to the
 * package's own labels, which are ugly but legible.
 */
function toolbarButtons(root: ParentNode, surface: HTMLElement): Array<Record<string, unknown>> {
  const icons = root.querySelector<HTMLElement>('[data-richtext-icons]')
  const commands = blockCommands(surface)

  return TOOLBAR_ACTIONS.map(([name, aria]) => {
    const icon = icons?.querySelector(`[data-icon="${name}"]`)
    const action = commands[name]
    return {
      name,
      aria,
      ...(icon ? { contentDefault: icon.outerHTML } : {}),
      ...(action ? { action } : {}),
    }
  })
}

/** The package's inline shortcuts, minus the `~~` pair that maps to `<s>`. */
const INLINE_SHORTCUTS: InlineShortcut[] = [
  { open: '**', close: '**', tag: 'b' },
  { open: '__', close: '__', tag: 'b' },
  { open: '*', close: '*', tag: 'i' },
  { open: '_', close: '_', tag: 'i' },
  { open: '`', close: '`', tag: 'code' },
]

/**
 * The block buttons, performed here rather than by the library.
 *
 * `Toolbar.handleButtonClick` runs its own formatting rather than the
 * editor's `execAction`, and that path does nothing at all for `h2`, `h3`,
 * `quote`, `pre` and `removeFormat` — the click registers, the selection is
 * found, and the content comes back unchanged. The two list buttons do act,
 * but produce `<p><ul><li>…</li></ul></p>`: a list nested inside the
 * paragraph it replaced, which is invalid and serializes wrongly.
 *
 * None of that is the platform. `document.execCommand('formatBlock', false,
 * 'h2')` returns true and yields `<h2>` in the same surface, so the commands
 * are available and it is the library's own implementation that is missing.
 * Passing a function as a button's `action` is the supported hook for this:
 * `createCustomButton` registers it in `customActions`, and `handleButtonClick`
 * calls it in place of the broken path.
 *
 * Bold and italic are left alone — those two the library does perform.
 */
function currentBlock(surface: HTMLElement): HTMLElement | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null

  let node: Node | null = selection.getRangeAt(0).commonAncestorContainer
  while (node && node !== surface) {
    if (node.nodeType === Node.ELEMENT_NODE && /^(?:P|H[1-6]|BLOCKQUOTE|PRE|LI)$/.test((node as HTMLElement).tagName))
      return node as HTMLElement
    node = node.parentNode
  }
  return null
}

/** Apply a block tag, or go back to a paragraph when it is already applied. */
function toggleBlock(surface: HTMLElement, tag: string): void {
  const block = currentBlock(surface)
  const already = block?.tagName.toLowerCase() === tag
  document.execCommand('formatBlock', false, already ? 'p' : tag)
}

function blockCommands(surface: HTMLElement): Record<string, () => void> {
  return {
    h2: () => toggleBlock(surface, 'h2'),
    h3: () => toggleBlock(surface, 'h3'),
    quote: () => toggleBlock(surface, 'blockquote'),
    pre: () => toggleBlock(surface, 'pre'),
    unorderedlist: () => document.execCommand('insertUnorderedList'),
    orderedlist: () => document.execCommand('insertOrderedList'),
    // "Clear formatting" means both: drop the inline marks and return the
    // block to a paragraph, which is what a writer means by it.
    removeFormat: () => {
      document.execCommand('removeFormat')
      if (currentBlock(surface)?.tagName !== 'P') document.execCommand('formatBlock', false, 'p')
    },
  }
}

/**
 * Keyboard shortcuts, as physical keys.
 *
 * `code` and not `key`: with a modifier held the character a key produces
 * moves around — shift-2 is `@`, option-1 is `¡` on a Mac — and it moves
 * differently on every layout, so matching on the character silently breaks
 * the chord for anyone not on a US keyboard. `code` names the key itself.
 *
 * Each one dispatches a click on its toolbar button rather than calling the
 * editor's `execAction`. That keeps one path through the formatting code, so
 * a shortcut can never diverge from the button beside it, and the button's
 * active state refreshes for free. It also sidesteps `execAction` having no
 * case for a code block.
 *
 * Headings are offset by one: the post's own title is the H1, so the first
 * heading a writer can place in the body is an H2. `Mod+Alt+1` giving "the
 * first heading available" is what the tooltips say, and matches what Docs
 * and Notion do with the same chord.
 *
 * The library's `keyboardCommands` option is not used, because it does
 * nothing: `options.keyboardCommands` is never read and
 * `addBuiltInExtension('keyboard-commands')` is never called, so the
 * extension is never constructed. Bold and italic work today only because the
 * browser handles them natively on a contenteditable — which is also how
 * `Mod+U` gets in, and underline is the one mark `toMarkdown` throws away.
 * Blocking it is the point of listing it here.
 */
interface Shortcut {
  code: string
  /** The toolbar action to click, or `false` to swallow the chord. */
  action: string | false
  alt?: boolean
  shift?: boolean
  /** How the key prints in the tooltip. */
  label?: string
}

const SHORTCUTS: Shortcut[] = [
  { code: 'KeyB', action: 'bold', label: 'B' },
  { code: 'KeyI', action: 'italic', label: 'I' },
  { code: 'Digit1', action: 'h2', alt: true, label: '1' },
  { code: 'Digit2', action: 'h3', alt: true, label: '2' },
  { code: 'Digit9', action: 'quote', shift: true, label: '9' },
  { code: 'Digit7', action: 'orderedlist', shift: true, label: '7' },
  { code: 'Digit8', action: 'unorderedlist', shift: true, label: '8' },
  { code: 'KeyC', action: 'pre', alt: true, label: 'C' },
  { code: 'Backslash', action: 'removeFormat', label: '\\' },
  // Underline has no Markdown spelling, so the browser's native Mod+U would
  // apply a tag that vanishes on the next keystroke. Swallow it.
  { code: 'KeyU', action: false },
]

/**
 * Recover a physical key name when the event arrives without one.
 *
 * `code` is normally always populated, but some chords deliver it empty — seen
 * here with `Mod+Alt+C`, which arrives as `key: 'c'` and `code: ''`. Falling
 * back to the character costs the layout independence `code` was chosen for,
 * so it is only reached when there is no `code` at all, and only for the
 * unshifted letters and digits the shortcut table actually uses.
 */
function codeForKey(key: string): string {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`
  if (/^[0-9]$/.test(key)) return `Digit${key}`
  if (key === '\\') return 'Backslash'
  return ''
}

const IS_APPLE = typeof navigator !== 'undefined'
  && /mac|iphone|ipad/i.test(navigator.userAgent)

/** `⌘⌥1` on a Mac, `Ctrl+Alt+1` everywhere else. */
function shortcutHint(shortcut: Shortcut): string {
  const mod = IS_APPLE ? '⌘' : 'Ctrl+'
  const alt = shortcut.alt ? (IS_APPLE ? '⌥' : 'Alt+') : ''
  const shift = shortcut.shift ? (IS_APPLE ? '⇧' : 'Shift+') : ''
  return `${mod}${alt}${shift}${shortcut.label}`
}

/**
 * The composer announces a programmatic write to a post body with this event.
 *
 * Assigning `textarea.value` fires nothing, so after the composer clears a
 * published post or loads one for editing, a mounted editor would still be
 * showing the old text — and would write it back on the next keystroke,
 * resurrecting a post that was just published. A dedicated event rather than a
 * synthetic `input` keeps the existing `input` handlers out of it.
 */
const BODY_SET_EVENT = 'ot:body-set'

function setupRichText(): void {
  const root = document.querySelector('[data-ot-page="composer"]')
  if (!root) return

  // Long-form is signalled by the title field being visible, which the
  // composer already toggles when the blog is a selected target. Reading that
  // rather than re-deriving it keeps one definition of "this is an essay".
  const title = root.querySelector<HTMLElement>('[data-compose-title]')
  const posts = root.querySelector<HTMLElement>('[data-composer-posts]')
  const isLongForm = (): boolean => Boolean(title && !title.classList.contains('hidden'))

  let teardown: (() => void) | null = null
  let mounted: { host: HTMLElement, textarea: HTMLTextAreaElement, surface: HTMLElement } | null = null
  // What we last wrote into the textarea, so a value that changed underneath
  // us is distinguishable from our own serialization.
  let lastWritten = ''
  let syncing = false

  // The composer rebuilds a post's markup when a draft is restored or a thread
  // segment is added, so the host is resolved per mount rather than captured
  // once. `data-active` is the composer's own marker for the focused post.
  const activePost = (): HTMLElement | null =>
    root.querySelector<HTMLElement>('[data-composer-post][data-active="true"]')
    ?? root.querySelector<HTMLElement>('[data-composer-post]')

  const unmount = (): void => {
    teardown?.()
    teardown = null
    if (mounted) {
      mounted.host.classList.add('hidden')
      mounted.host.innerHTML = ''
      mounted.textarea.classList.remove('hidden')
      mounted.textarea.removeEventListener(BODY_SET_EVENT, reseed)
      mounted = null
    }
  }

  function reseed(): void {
    if (!mounted || syncing) return
    const value = mounted.textarea.value
    if (value === lastWritten) return
    lastWritten = value
    mounted.surface.innerHTML = markdownToHtml(value)
  }

  const mount = (host: HTMLElement, textarea: HTMLTextAreaElement): void => {
    host.innerHTML = ''

    // The toolbar goes in its own slot above the writing, and the editor is
    // told to render into it. Medium's floating toolbar only appears once
    // there is a selection, which makes a mounted rich editor and a plain
    // textarea look identical while you type — there is nothing on screen to
    // find. A visible bar is what tells a writer the formatting is there.
    const bar = document.createElement('div')
    bar.dataset.richtextToolbar = ''
    host.appendChild(bar)

    const surface = document.createElement('div')
    // The surface carries the textarea's own type so switching modes does not
    // reflow the writing.
    surface.className = 'min-h-36 w-full leading-relaxed text-[18px] text-ink outline-none medium-editor-element'
    host.appendChild(surface)

    // Seed from whatever the writer already had, so switching modes never
    // costs them a draft.
    lastWritten = textarea.value
    surface.innerHTML = markdownToHtml(textarea.value)

    host.classList.remove('hidden')
    textarea.classList.add('hidden')
    textarea.addEventListener(BODY_SET_EVENT, reseed)
    mounted = { host, textarea, surface }

    teardown = mountMediumEditor({
      element: surface,
      // The textarea already carries the draft, and the composer persists it.
      // A second copy in localStorage would be a second source of truth.
      storageKey: false,
      editorOptions: {
        placeholder: { text: 'Write the piece…' },
        toolbar: {
          buttons: toolbarButtons(root, surface),
          allowMultiParagraphSelection: true,
          // Always on, in its own slot, rather than floating over the text on
          // selection. `updateOnEmptySelection` keeps the active states honest
          // when the caret just sits inside a heading or a list.
          static: true,
          relativeContainer: bar,
          updateOnEmptySelection: true,
        },
        // Typing Markdown is how most people already write long-form, and
        // every construct here is one `toMarkdown` can serialize back.
        markdownShortcuts: { inline: INLINE_SHORTCUTS },
        anchor: { placeholderText: 'Paste or type a link' },
      },
      onChange(html: string) {
        if (syncing) return
        syncing = true
        lastWritten = isEmptyHtml(html) ? '' : toMarkdown(html)
        textarea.value = lastWritten
        // The composer listens on `input` for counting, variants and drafts.
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        syncing = false
      },
    })

    const button = (action: string): HTMLElement | null =>
      bar.querySelector(`.medium-editor-toolbar [data-action="${action}"]`)

    const onKeydown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey)) return

      const pressed = event.code || codeForKey(event.key)
      const match = SHORTCUTS.find(shortcut =>
        shortcut.code === pressed
        && Boolean(shortcut.alt) === event.altKey
        && Boolean(shortcut.shift) === event.shiftKey)
      if (!match) return

      // Claimed either way: a chord we handle must not also reach the
      // browser's own contenteditable handling, and one we refuse — `Mod+U` —
      // is listed precisely so the browser does not apply it.
      event.preventDefault()
      if (match.action === false) return

      button(match.action)?.click()
    }

    surface.addEventListener('keydown', onKeydown)

    // The hint goes on `title` only. `aria-label` stays the plain name,
    // because a screen reader announcing "Bold ⌘B" reads the glyphs out.
    SHORTCUTS.forEach((shortcut) => {
      if (shortcut.action === false) return
      const target = button(shortcut.action)
      if (target) target.title = `${target.title} (${shortcutHint(shortcut)})`
    })

    const destroy = teardown
    teardown = () => {
      surface.removeEventListener('keydown', onKeydown)
      destroy?.()
    }
  }

  const sync = (): void => {
    const post = activePost()
    const host = post?.querySelector<HTMLElement>('[data-richtext-host]')
    const textarea = post?.querySelector<HTMLTextAreaElement>('[data-bluesky-text]')

    if (!host || !textarea || !isLongForm()) {
      unmount()
      return
    }

    // Already on this textarea: leave the writer's caret where it is.
    if (mounted?.textarea === textarea) return

    unmount()
    mount(host, textarea)
  }

  if (title) {
    // The composer toggles the title's `hidden` class rather than firing an
    // event, so the class is what there is to observe.
    new MutationObserver(sync).observe(title, { attributes: true, attributeFilter: ['class'] })
  }

  if (posts) {
    // A restored draft calls `replaceChildren` on this element, which detaches
    // the post the editor was mounted on. Watching only direct children keeps
    // the editor's own edits to the surface out of this.
    new MutationObserver(sync).observe(posts, { childList: true })
    new MutationObserver(sync).observe(posts, { subtree: true, attributes: true, attributeFilter: ['data-active'] })
  }

  sync()
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupRichText)
else setupRichText()

// Re-run after client-side navigation, since the composer is swapped in by the
// stx router rather than reloaded.
document.addEventListener('stx:navigated', setupRichText)

export { BODY_SET_EVENT, setupRichText }
