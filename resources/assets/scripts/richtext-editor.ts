/** Mount the lazy long-form editor against the composer's controlled textarea. */
import type { BlogFontSize } from '../../../app/Support/Social/blog-markdown'
import { sanitize } from '@stacksjs/sanitizer'
import { parseMarkdown } from '@stacksjs/ts-md'
import { isEmptyHtml, toMarkdown } from 'ts-medium-editor'
import { mountMediumEditor } from 'ts-medium-editor/stx'
import {
  BLOG_CLASS_TO_FONT_SIZE,
  BLOG_FONT_SIZE_CLASS,
  BLOG_FONT_SIZES,
  DEFAULT_BLOG_FONT_SIZE,
  expandBlogFontSizes,
} from '../../../app/Support/Social/blog-markdown'
import en from '../../../locales/blog-editor/en.json'
import es from '../../../locales/blog-editor/es.json'
import { blogToolbarIcons } from '../../components/blog-toolbar-icons'

const ZERO_WIDTH_ANCHOR = '\u200B'
const SIZED_SPAN_CLASSES = new Set(Object.keys(BLOG_CLASS_TO_FONT_SIZE))

/** Seed or refresh an editor from the Markdown stored in a draft. */
function renderDraft(surface: HTMLElement, markdown: string): void {
  const html = expandBlogFontSizes(parseMarkdown(markdown, { breaks: true, headerIds: false }))
  // security-ignore: code/inner-html The Markdown renderer's output passes through the shared sanitizer.
  surface.innerHTML = sanitize(html, 'markdown').trim()
}

const toolbarLabels = {
  en: en satisfies Record<keyof typeof blogToolbarIcons, string>,
  es: es satisfies typeof en,
}

const editorCopy = {
  en: {
    label: 'Blog post body',
    placeholder: 'Write the post…',
    toolbar: 'Formatting',
    link: 'Paste or type a link',
    fontSize: 'Font size',
    decreaseFontSize: 'Decrease font size',
    increaseFontSize: 'Increase font size',
  },
  es: {
    label: 'Texto de la entrada del blog',
    placeholder: 'Escribe el artículo…',
    toolbar: 'Formato',
    link: 'Pega o escribe un enlace',
    fontSize: 'Tamaño de letra',
    decreaseFontSize: 'Reducir tamaño de letra',
    increaseFontSize: 'Aumentar tamaño de letra',
  },
}

function toolbarButtons(root: HTMLElement) {
  const labels = toolbarLabels[root.lang === 'es' ? 'es' : 'en']
  return (Object.keys(blogToolbarIcons) as Array<keyof typeof blogToolbarIcons>).map(name => ({
    name,
    aria: labels[name],
    contentDefault: `<span class="block size-4 ${blogToolbarIcons[name]}" data-icon="${name}" aria-hidden="true"></span>`,
  }))
}

function isSizedSpan(node: Node | null): node is HTMLSpanElement {
  if (!node || node.nodeType !== 1 || (node as HTMLElement).tagName !== 'SPAN') return false
  const el = node as HTMLSpanElement
  for (const cls of el.classList) {
    if (SIZED_SPAN_CLASSES.has(cls)) return true
  }
  return false
}

function spanFontSize(el: HTMLElement): BlogFontSize | null {
  for (const cls of el.classList) {
    const size = BLOG_CLASS_TO_FONT_SIZE[cls]
    if (size) return size
  }
  return null
}

function blockDefaultFontSize(node: Node | null, surface: HTMLElement): BlogFontSize {
  let current: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (current && current !== surface) {
    if (current.nodeType === 1) {
      const tag = (current as HTMLElement).tagName
      if (tag === 'H1') return 30
      if (tag === 'H2') return 24
      if (tag === 'H3') return 20
    }
    current = current.parentNode
  }
  return DEFAULT_BLOG_FONT_SIZE
}

function resolveNodeFontSize(node: Node | null, surface: HTMLElement): BlogFontSize {
  let current: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (current && current !== surface) {
    if (current.nodeType === 1) {
      const explicit = spanFontSize(current as HTMLElement)
      if (explicit) return explicit
    }
    current = current.parentNode
  }
  return blockDefaultFontSize(node, surface)
}

function isRangeInSurface(range: Range | null, surface: HTMLElement): range is Range {
  return Boolean(range && (range.commonAncestorContainer === surface || surface.contains(range.commonAncestorContainer)))
}

function collectSelectedTextSlices(range: Range): Array<{ node: Text, text: string }> {
  if (range.collapsed) return []
  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
    const textNode = range.startContainer as Text
    const slice = textNode.data.slice(range.startOffset, range.endOffset)
    return slice.length > 0 ? [{ node: textNode, text: slice }] : []
  }

  const slices: Array<{ node: Text, text: string }> = []
  const state = { started: false, ended: false }
  const visit = (node: Node): void => {
    if (state.ended) return
    if (node.nodeType === 3) {
      const textNode = node as Text
      if (textNode === range.startContainer) {
        state.started = true
        const slice = textNode.data.slice(range.startOffset)
        if (slice.length > 0) slices.push({ node: textNode, text: slice })
        return
      }
      if (textNode === range.endContainer) {
        const slice = textNode.data.slice(0, range.endOffset)
        if (slice.length > 0) slices.push({ node: textNode, text: slice })
        state.ended = true
        return
      }
      if (state.started && textNode.data.length > 0) slices.push({ node: textNode, text: textNode.data })
      return
    }
    const children = node.childNodes
    for (let i = 0; i <= children.length; i++) {
      if (node === range.startContainer && i === range.startOffset) state.started = true
      if (node === range.endContainer && i === range.endOffset) {
        state.ended = true
        return
      }
      if (i < children.length) {
        visit(children[i]!)
        if (state.ended) return
      }
    }
  }
  visit(range.commonAncestorContainer)
  return slices
}

function readSelectionFontSizeState(surface: HTMLElement, range: Range | null): { display: string, stepBase: BlogFontSize } {
  if (!isRangeInSurface(range, surface)) {
    return { display: String(DEFAULT_BLOG_FONT_SIZE), stepBase: DEFAULT_BLOG_FONT_SIZE }
  }
  if (range.collapsed) {
    let target: Node | null = range.startContainer
    if (target.nodeType === 1 && range.startOffset < target.childNodes.length) {
      const child = target.childNodes[range.startOffset]!
      if (child.nodeType === 1 && (child as HTMLElement).tagName !== 'BR') target = child
    }
    const size = resolveNodeFontSize(target, surface)
    return { display: String(size), stepBase: size }
  }

  const slices = collectSelectedTextSlices(range)
  const nonEmpty = slices.filter(item => item.text.replace(/\u200B/g, '').length > 0)
  const meaningful = nonEmpty.filter(item => /\S/.test(item.text.replace(/\u200B/g, '')))
  const targets = meaningful.length > 0 ? meaningful : nonEmpty
  if (targets.length === 0) {
    const size = resolveNodeFontSize(range.startContainer, surface)
    return { display: String(size), stepBase: size }
  }

  const firstSize = resolveNodeFontSize(targets[0]!.node, surface)
  const uniform = targets.every(item => resolveNodeFontSize(item.node, surface) === firstSize)
  return { display: uniform ? String(firstSize) : '', stepBase: firstSize }
}

function isolateNodeFromSizedSpans(target: Node, surface: HTMLElement): void {
  const doc = surface.ownerDocument
  while (target.parentNode && target.parentNode !== surface) {
    let sized: HTMLSpanElement | null = null
    let branch: Node = target
    let cursor: Node | null = target.parentNode
    while (cursor && cursor !== surface) {
      if (isSizedSpan(cursor)) {
        sized = cursor
        break
      }
      branch = cursor
      cursor = cursor.parentNode
    }
    if (!sized || !sized.parentNode) break

    // Split direct children of `sized` around `branch`; if `branch` is deeper
    // inside an inline tag (e.g. `<strong>`), split that inline ancestor first.
    while (branch.parentNode && branch.parentNode !== sized) {
      const inlineParent = branch.parentNode as HTMLElement
      const beforeInline = inlineParent.cloneNode(false) as HTMLElement
      while (inlineParent.firstChild && inlineParent.firstChild !== branch) {
        beforeInline.appendChild(inlineParent.firstChild)
      }
      if (beforeInline.firstChild) inlineParent.before(beforeInline)

      const afterInline = inlineParent.cloneNode(false) as HTMLElement
      while (branch.nextSibling) {
        afterInline.appendChild(branch.nextSibling)
      }
      if (afterInline.firstChild) inlineParent.after(afterInline)
      branch = inlineParent
    }

    const beforeSpan = doc.createElement('span')
    beforeSpan.className = sized.className
    while (sized.firstChild && sized.firstChild !== branch) {
      beforeSpan.appendChild(sized.firstChild)
    }
    if (beforeSpan.firstChild) sized.before(beforeSpan)

    const afterSpan = doc.createElement('span')
    afterSpan.className = sized.className
    while (branch.nextSibling) {
      afterSpan.appendChild(branch.nextSibling)
    }
    if (afterSpan.firstChild) sized.after(afterSpan)

    sized.replaceWith(branch)
  }
}

function mergeAdjacentSizedSpans(surface: HTMLElement): void {
  const spans = Array.from(surface.querySelectorAll('span'))
  for (const span of spans) {
    if (!span.isConnected || !isSizedSpan(span)) continue
    let next = span.nextSibling
    while (next && isSizedSpan(next) && next.className === span.className) {
      const sibling = next
      next = sibling.nextSibling
      while (sibling.firstChild) span.appendChild(sibling.firstChild)
      sibling.remove()
    }
  }
}

function applyFontSizeToSurface(surface: HTMLElement, range: Range, targetSize: BlogFontSize): boolean {
  const doc = surface.ownerDocument
  const win = doc.defaultView
  const selection = win?.getSelection()
  if (!selection) return false

  if (range.collapsed) {
    const baseSize = blockDefaultFontSize(range.startContainer, surface)
    let anchorSpan: HTMLSpanElement | null = null
    let cursor: Node | null = range.startContainer.nodeType === 3 ? range.startContainer.parentNode : range.startContainer
    while (cursor && cursor !== surface) {
      if (isSizedSpan(cursor)) {
        anchorSpan = cursor
        break
      }
      cursor = cursor.parentNode
    }

    if (anchorSpan && (anchorSpan.textContent || '').replace(/\u200B/g, '') === '') {
      if (targetSize === baseSize) {
        const anchorText = doc.createTextNode(ZERO_WIDTH_ANCHOR)
        anchorSpan.replaceWith(anchorText)
        const nextRange = doc.createRange()
        nextRange.setStart(anchorText, anchorText.data.length)
        nextRange.collapse(true)
        selection.removeAllRanges()
        selection.addRange(nextRange)
      }
      else {
        anchorSpan.className = BLOG_FONT_SIZE_CLASS[targetSize as Exclude<BlogFontSize, 18>] ?? `text-lg`
        if (!anchorSpan.firstChild) anchorSpan.appendChild(doc.createTextNode(ZERO_WIDTH_ANCHOR))
        const textChild = anchorSpan.firstChild!
        const nextRange = doc.createRange()
        nextRange.setStart(textChild, textChild.textContent?.length ?? 0)
        nextRange.collapse(true)
        selection.removeAllRanges()
        selection.addRange(nextRange)
      }
      return false
    }

    const currentSize = resolveNodeFontSize(range.startContainer, surface)
    if (currentSize === targetSize) return false

    const marker = doc.createTextNode(ZERO_WIDTH_ANCHOR)
    range.insertNode(marker)
    isolateNodeFromSizedSpans(marker, surface)

    let caretText = marker
    if (targetSize !== baseSize) {
      const wrapper = doc.createElement('span')
      wrapper.className = BLOG_FONT_SIZE_CLASS[targetSize as Exclude<BlogFontSize, 18>] ?? 'text-lg'
      marker.replaceWith(wrapper)
      wrapper.appendChild(marker)
      caretText = marker
    }

    const nextRange = doc.createRange()
    nextRange.setStart(caretText, caretText.data.length)
    nextRange.collapse(true)
    selection.removeAllRanges()
    selection.addRange(nextRange)
    return false
  }

  // Split partially-selected start/end text nodes so selected text nodes are 100% contained
  if (range.endContainer.nodeType === 3) {
    const endText = range.endContainer as Text
    if (range.endOffset > 0 && range.endOffset < endText.data.length) {
      endText.splitText(range.endOffset)
    }
  }
  if (range.startContainer.nodeType === 3) {
    const startText = range.startContainer as Text
    const sameNode = range.startContainer === range.endContainer
    const prevEnd = range.endOffset
    const prevStart = range.startOffset
    if (prevStart > 0 && prevStart < startText.data.length) {
      const tail = startText.splitText(prevStart)
      range.setStart(tail, 0)
      if (sameNode) range.setEnd(tail, prevEnd - prevStart)
    }
  }

  const slices = collectSelectedTextSlices(range)
  const textNodes = slices.map(item => item.node).filter(node => node.data.length > 0)
  if (textNodes.length === 0) return false

  for (const textNode of textNodes) {
    isolateNodeFromSizedSpans(textNode, surface)
    const baseSize = blockDefaultFontSize(textNode, surface)
    if (targetSize !== baseSize) {
      const wrapper = doc.createElement('span')
      wrapper.className = BLOG_FONT_SIZE_CLASS[targetSize as Exclude<BlogFontSize, 18>] ?? 'text-lg'
      textNode.replaceWith(wrapper)
      wrapper.appendChild(textNode)
    }
  }

  mergeAdjacentSizedSpans(surface)

  const first = textNodes[0]!
  const last = textNodes[textNodes.length - 1]!
  if (first.isConnected && last.isConnected) {
    const restored = doc.createRange()
    restored.setStart(first, 0)
    restored.setEnd(last, last.data.length)
    selection.removeAllRanges()
    selection.addRange(restored)
  }
  return true
}

function serializeSurfaceToMarkdown(surface: HTMLElement): string {
  const clone = surface.cloneNode(true) as HTMLElement
  const doc = surface.ownerDocument

  const walker = doc.createTreeWalker(clone, 4) // NodeFilter.SHOW_TEXT
  let currentText = walker.nextNode() as Text | null
  while (currentText) {
    if (currentText.data.includes(ZERO_WIDTH_ANCHOR)) {
      currentText.data = currentText.data.replace(/\u200B/g, '')
    }
    currentText = walker.nextNode() as Text | null
  }

  if (isEmptyHtml(clone.innerHTML)) return ''

  // Decorate sized spans from innermost to outermost with `{size:N}...{/size}`
  // while lifting leading/trailing whitespace outside the markers.
  const sizedSpans = Array.from(clone.querySelectorAll('span')).filter(span => isSizedSpan(span)).reverse()
  for (const span of sizedSpans) {
    const size = spanFontSize(span)
    if (!size || size === DEFAULT_BLOG_FONT_SIZE) {
      span.replaceWith(...Array.from(span.childNodes))
      continue
    }
    const rawText = span.textContent || ''
    if (!rawText.trim()) {
      span.replaceWith(...Array.from(span.childNodes))
      continue
    }

    // Lift leading whitespace text outside `{size:N}`
    while (span.firstChild?.nodeType === 3) {
      const firstText = span.firstChild as Text
      const match = /^\s+/.exec(firstText.data)
      if (!match) break
      span.before(doc.createTextNode(match[0]))
      firstText.data = firstText.data.slice(match[0].length)
      if (!firstText.data) firstText.remove()
      else break
    }
    // Lift trailing whitespace text outside `{/size}`
    while (span.lastChild?.nodeType === 3) {
      const lastText = span.lastChild as Text
      const match = /\s+$/.exec(lastText.data)
      if (!match) break
      span.after(doc.createTextNode(match[0]))
      lastText.data = lastText.data.slice(0, -match[0].length)
      if (!lastText.data) lastText.remove()
      else break
    }

    span.prepend(doc.createTextNode(`{size:${size}}`))
    span.append(doc.createTextNode('{/size}'))
    span.replaceWith(...Array.from(span.childNodes))
  }

  let markdown = toMarkdown(clone)
  // Keep `{size:N}...{/size}` outside inline emphasis delimiters (`**` and `_`)
  // so mid-word bold/italic runs remain valid CommonMark flanking delimiters.
  let previous = ''
  while (markdown !== previous) {
    previous = markdown
    markdown = markdown.replace(/(\*\*|_)(\{size:\d+\})([\s\S]*?)(\{\/size\})\1/g, '$2$1$3$1$4')
  }
  return markdown
}

const boundComposers = new WeakSet<HTMLElement>()

export function setupRichText(root: HTMLElement): void {
  if (boundComposers.has(root)) return
  const posts = root.querySelector('[data-composer-posts]')
  const title = root.querySelector('[data-compose-title]')
  if (!posts || !title) return
  boundComposers.add(root)

  let mountedField: HTMLTextAreaElement | null = null
  let unmount = () => {}

  function mount(field: HTMLTextAreaElement, host: HTMLElement): void {
    const doc = field.ownerDocument
    const win = doc.defaultView
    const hadFocus = doc.activeElement === field
    const surface = doc.createElement('div')
    surface.className = 'min-h-36 w-full leading-relaxed text-[18px] text-ink outline-none medium-editor-element'
    surface.setAttribute('role', 'textbox')
    surface.setAttribute('aria-multiline', 'true')
    const copy = editorCopy[root.lang === 'es' ? 'es' : 'en']
    surface.setAttribute('aria-label', field.getAttribute('aria-label') || host.dataset.editorLabel || copy.label)
    surface.setAttribute('data-focus-outline', '')
    renderDraft(surface, field.value)
    // The toolbar sits in its own bar above the writing and never hides. A
    // toolbar that appears only on a selection leaves nothing on screen to
    // tell this editor from a plain text box.
    const bar = doc.createElement('div')
    bar.setAttribute('data-richtext-toolbar', '')
    host.replaceChildren(bar, surface)
    host.classList.remove('hidden')
    field.classList.add('hidden')
    mountedField = field

    let applyingModel = false
    const emitModelValue = (): void => {
      if (applyingModel || field.readOnly) return
      field.value = serializeSurfaceToMarkdown(surface)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }

    const teardown = mountMediumEditor({
      element: surface,
      storageKey: false,
      editorOptions: {
        placeholder: { text: host.dataset.editorPlaceholder || copy.placeholder },
        anchor: { placeholderText: host.dataset.linkPlaceholder || copy.link },
        // Underline has no Markdown spelling, so the browser's own Cmd+U would
        // add one that disappears on the next save. The chord is swallowed.
        keyboardCommands: {
          commands: [
            { command: 'bold', key: 'b', meta: true },
            { command: 'italic', key: 'i', meta: true },
            { command: false, key: 'u', meta: true },
          ],
        },
        toolbar: {
          static: true,
          relativeContainer: bar,
          updateOnEmptySelection: true,
          ariaLabel: host.dataset.toolbarLabel || copy.toolbar,
          buttons: toolbarButtons(root),
        },
      },
      onChange() {
        emitModelValue()
      },
    })

    // Mount Google-Docs-style font-size stepper + dropdown (`[ − ] [ 18 ▾ ] [ + ]`)
    const toolbarEl = bar.querySelector<HTMLElement>('.medium-editor-toolbar')
    const fontsizeGroup = doc.createElement('div')
    fontsizeGroup.className = 'inline-flex gap-0.5 items-center px-1 border-l border-line'
    fontsizeGroup.setAttribute('data-fontsize-group', '')

    const decreaseBtn = doc.createElement('button')
    decreaseBtn.type = 'button'
    decreaseBtn.className = 'font-mono medium-editor-action'
    decreaseBtn.setAttribute('data-fontsize-step', '-1')
    decreaseBtn.setAttribute('aria-label', copy.decreaseFontSize)
    decreaseBtn.title = copy.decreaseFontSize
    decreaseBtn.textContent = '\u2212'

    const sizeSelect = doc.createElement('select')
    sizeSelect.className = 'px-1.5 h-7 font-mono text-ink text-xs bg-panel border border-line outline-none rounded-md cursor-pointer'
    sizeSelect.setAttribute('data-fontsize-select', '')
    sizeSelect.setAttribute('aria-label', copy.fontSize)
    sizeSelect.title = copy.fontSize

    const mixedOption = doc.createElement('option')
    mixedOption.value = ''
    mixedOption.hidden = true
    mixedOption.disabled = true
    mixedOption.textContent = '\u2014'
    sizeSelect.appendChild(mixedOption)

    for (const size of BLOG_FONT_SIZES) {
      const opt = doc.createElement('option')
      opt.value = String(size)
      opt.textContent = String(size)
      if (size === DEFAULT_BLOG_FONT_SIZE) opt.selected = true
      sizeSelect.appendChild(opt)
    }

    const increaseBtn = doc.createElement('button')
    increaseBtn.type = 'button'
    increaseBtn.className = 'font-mono medium-editor-action'
    increaseBtn.setAttribute('data-fontsize-step', '1')
    increaseBtn.setAttribute('aria-label', copy.increaseFontSize)
    increaseBtn.title = copy.increaseFontSize
    increaseBtn.textContent = '+'

    fontsizeGroup.append(decreaseBtn, sizeSelect, increaseBtn)
    const italicBtn = toolbarEl?.querySelector('[data-action="italic"]')
    if (italicBtn) italicBtn.after(fontsizeGroup)
    else toolbarEl?.appendChild(fontsizeGroup)

    let savedEditorRange: Range | null = null
    let currentStepBase: BlogFontSize = DEFAULT_BLOG_FONT_SIZE

    const syncFontSizeControls = (): void => {
      const sel = win?.getSelection()
      const liveRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null
      if (isRangeInSurface(liveRange, surface)) {
        savedEditorRange = liveRange.cloneRange()
      }
      const activeRange = isRangeInSurface(liveRange, surface) ? liveRange : savedEditorRange
      const state = readSelectionFontSizeState(surface, activeRange)
      currentStepBase = state.stepBase
      sizeSelect.value = state.display
      const idx = BLOG_FONT_SIZES.indexOf(state.stepBase)
      decreaseBtn.disabled = field.readOnly || (state.display !== '' && idx <= 0)
      increaseBtn.disabled = field.readOnly || (state.display !== '' && idx >= BLOG_FONT_SIZES.length - 1)
      sizeSelect.disabled = field.readOnly
    }

    const ensureActiveEditorRange = (): Range | null => {
      const sel = win?.getSelection()
      if (!sel) return null
      if (sel.rangeCount > 0 && isRangeInSurface(sel.getRangeAt(0), surface)) {
        if (doc.activeElement !== surface) {
          const keep = sel.getRangeAt(0).cloneRange()
          surface.focus()
          sel.removeAllRanges()
          sel.addRange(keep)
        }
        return sel.getRangeAt(0)
      }
      surface.focus()
      if (isRangeInSurface(savedEditorRange, surface)) {
        const restored = savedEditorRange.cloneRange()
        sel.removeAllRanges()
        sel.addRange(restored)
        return restored
      }
      const end = doc.createRange()
      end.selectNodeContents(surface)
      end.collapse(false)
      sel.removeAllRanges()
      sel.addRange(end)
      return end
    }

    const commitFontSize = (nextSize: BlogFontSize): void => {
      if (field.readOnly) return
      const range = ensureActiveEditorRange()
      if (!range) return
      const changedContent = applyFontSizeToSurface(surface, range, nextSize)
      syncFontSizeControls()
      if (changedContent) surface.dispatchEvent(new Event('input', { bubbles: true }))
    }

    fontsizeGroup.addEventListener('click', event => event.stopPropagation())
    sizeSelect.addEventListener('mousedown', () => {
      const sel = win?.getSelection()
      if (sel && sel.rangeCount > 0 && isRangeInSurface(sel.getRangeAt(0), surface)) {
        savedEditorRange = sel.getRangeAt(0).cloneRange()
      }
    })
    sizeSelect.addEventListener('change', () => {
      const chosen = Number(sizeSelect.value) as BlogFontSize
      if (BLOG_FONT_SIZES.includes(chosen)) commitFontSize(chosen)
    })
    decreaseBtn.addEventListener('click', (event) => {
      event.preventDefault()
      const idx = BLOG_FONT_SIZES.indexOf(currentStepBase)
      if (idx > 0) commitFontSize(BLOG_FONT_SIZES[idx - 1]!)
    })
    increaseBtn.addEventListener('click', (event) => {
      event.preventDefault()
      const idx = BLOG_FONT_SIZES.indexOf(currentStepBase)
      if (idx >= 0 && idx < BLOG_FONT_SIZES.length - 1) commitFontSize(BLOG_FONT_SIZES[idx + 1]!)
    })

    doc.addEventListener('selectionchange', syncFontSizeControls)
    surface.addEventListener('keyup', syncFontSizeControls)
    surface.addEventListener('mouseup', syncFontSizeControls)

    // Hide the font-size group whenever MediumEditor's link input form takes over the bar
    const anchorForm = toolbarEl?.querySelector<HTMLElement>('.medium-editor-toolbar-form')
    const formObserver = anchorForm
      ? new MutationObserver(() => {
          const open = anchorForm.style.display !== 'none' && anchorForm.style.display !== ''
          fontsizeGroup.classList.toggle('hidden', open)
        })
      : null
    formObserver?.observe(anchorForm!, { attributes: true, attributeFilter: ['style', 'class'] })

    function updateFromModel(event: Event): void {
      const value: unknown = (event as CustomEvent).detail
      if (typeof value !== 'string') return
      applyingModel = true
      try {
        renderDraft(surface, value)
        savedEditorRange = null
        syncFontSizeControls()
      }
      finally { applyingModel = false }
    }

    function focus(event: Event): void {
      event.preventDefault()
      surface.focus()
    }

    const updateReadonly = () => {
      surface.setAttribute('contenteditable', String(!field.readOnly))
      surface.setAttribute('aria-readonly', String(field.readOnly))
      syncFontSizeControls()
    }
    const readOnly = new MutationObserver(updateReadonly)
    readOnly.observe(field, { attributes: true, attributeFilter: ['readonly'] })
    updateReadonly()
    if (hadFocus) surface.focus()
    field.addEventListener('postline:composer-text', updateFromModel)
    field.addEventListener('postline:composer-focus', focus)
    unmount = () => {
      readOnly.disconnect()
      formObserver?.disconnect()
      doc.removeEventListener('selectionchange', syncFontSizeControls)
      surface.removeEventListener('keyup', syncFontSizeControls)
      surface.removeEventListener('mouseup', syncFontSizeControls)
      field.removeEventListener('postline:composer-text', updateFromModel)
      field.removeEventListener('postline:composer-focus', focus)
      teardown()
      host.replaceChildren()
      host.classList.add('hidden')
      field.classList.remove('hidden')
      mountedField = null
      unmount = () => {}
    }
  }

  const sync = (): void => {
    if (title.classList.contains('hidden')) {
      unmount()
      return
    }
    const host = posts.querySelector<HTMLElement>('[data-richtext-host]')
    const field = host?.closest('[data-composer-post]')?.querySelector<HTMLTextAreaElement>('[data-bluesky-text]')
    if (!host || !field || field === mountedField) return
    unmount()
    mount(field, host)
  }

  const observer = new MutationObserver(sync)
  observer.observe(title, { attributes: true, attributeFilter: ['class'] })
  observer.observe(posts, { childList: true, subtree: true })
  const disposeAfterNavigation = (): void => {
    if (root.isConnected) return
    observer.disconnect()
    unmount()
    window.removeEventListener('stx:load', disposeAfterNavigation)
  }
  window.addEventListener('stx:load', disposeAfterNavigation)
  sync()
}
