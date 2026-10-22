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
 * Every one of these round-trips through `toMarkdown`. `underline` and
 * `strikethrough` are deliberately absent; see the module comment.
 */
const TOOLBAR_BUTTONS = [
  'bold',
  'italic',
  'anchor',
  'h2',
  'h3',
  'quote',
  'unorderedlist',
  'orderedlist',
  'pre',
  'removeFormat',
]

/** The package's inline shortcuts, minus the `~~` pair that maps to `<s>`. */
const INLINE_SHORTCUTS: InlineShortcut[] = [
  { open: '**', close: '**', tag: 'b' },
  { open: '__', close: '__', tag: 'b' },
  { open: '*', close: '*', tag: 'i' },
  { open: '_', close: '_', tag: 'i' },
  { open: '`', close: '`', tag: 'code' },
]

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
        toolbar: { buttons: TOOLBAR_BUTTONS, allowMultiParagraphSelection: true },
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
