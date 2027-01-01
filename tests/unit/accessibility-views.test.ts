import { describe, expect, test } from 'bun:test'

async function readSource(relativePath: string): Promise<string> {
  return await Bun.file(new URL(`../../${relativePath}`, import.meta.url)).text()
}

describe('workspace view accessibility contracts (#160)', () => {
  test('timeline uses tabpanel wiring, semantic headings, live status, and contextual item labels', async () => {
    const timeline = await readSource('resources/views/timeline.stx')
    expect(timeline).toContain('id="timeline-tab-for-you" aria-controls="timeline-feed-panel"')
    expect(timeline).toContain('id="timeline-tab-latest" aria-controls="timeline-feed-panel"')
    expect(timeline).toContain('id="timeline-tab-saved" aria-controls="timeline-feed-panel"')
    expect(timeline).toContain('role="tabpanel" id="timeline-feed-panel" :aria-labelledby="activeModeTabId()"')
    expect(timeline).toContain('<h2 class="m-0 font-semibold text-ink text-sm">{{ timelineText.following }}</h2>')
    expect(timeline).toContain('<h2 class="m-0 font-semibold text-ink text-sm">{{ timelineText.followedBlogs }}</h2>')
    expect(timeline).toContain('<h3 class="m-0 font-semibold text-muted text-xs tracking-wider uppercase">{{ timelineText.starterBlogs }}</h3>')
    expect(timeline).toContain('<h2 class="m-0 font-semibold text-ink text-sm">{{ timelineText.personalizeTitle }}</h2>')
    expect(timeline).toContain('role="status" aria-live="polite" :text="metaText()"')
    expect(timeline).toContain('role="group" aria-label="{{ timelineText.allTopics }}"')
    expect(timeline).toContain(':aria-controls="\'timeline-reader-\' + item.uuid"')
    expect(timeline).toContain(':id="\'timeline-reader-\' + item.uuid"')
    expect(timeline).toContain(':aria-pressed="item.read ? \'true\' : \'false\'"')
    expect(timeline).toContain(':aria-label="`${copy.syncBlog}: ${blog.name}`"')
    expect(timeline).toContain(':aria-label="`${copy.unfollowBlog}: ${blog.name}`"')
    expect(timeline).toContain(':ariaLabel="`${copy.followBlogAction}: ${rec.name}`"')
  })

  test('writing disambiguates per-post actions and shows a visible focus ring on file import', async () => {
    const writing = await readSource('resources/views/writing.stx')
    expect(writing).toContain(':ariaLabel="`${copy.publishToOpenTimes}: ${item.title}`"')
    expect(writing).toContain(':aria-label="`${copy.viewLive}: ${item.title}`"')
    expect(writing).toContain(':aria-label="`${copy.edit}: ${item.title}`"')
    expect(writing).toContain(':ariaLabel="`${item.published ? copy.takeDown : copy.putBack}: ${item.title}`"')
    expect(writing).toContain(':ariaLabel="`${copy.deleteAction}: ${item.title}`"')
    expect(writing).not.toContain('focus-within:outline-none')
    const interactionCss = await readSource('resources/data/interaction-css.ts')
    expect(interactionCss).toContain('label:has(>input[type="file"].sr-only:focus-visible)')
  })

  test('composer moves keyboard focus into live preview, wires variant controls, and keeps label-in-name on paste toggle', async () => {
    const composer = await readSource('resources/views/composer.stx')
    expect(composer).toContain('data-variant-toggle aria-controls="composer-variant-panel"')
    expect(composer).toContain('id="composer-variant-panel" class="grid gap-2 mt-2" data-variant-panel')
    expect(composer).toContain('id="c-prev" ref="previewSection" tabindex="-1"')
    expect(composer).toContain('const back = panel?.querySelector<HTMLButtonElement>(\'[data-preview-back]\')')
    expect(composer).toContain('if (back) back.focus()')

    const richtext = await readSource('resources/assets/scripts/richtext-editor.ts')
    expect(richtext).toContain('toggleBtn.setAttribute(\'aria-label\', `${label}: ${hint}`)')
    expect(richtext).toContain('focus-visible:ring-2 focus-visible:ring-focus')
  })

  test('channels and settings announce errors with role=alert, label duplicate actions, and focus-ring file labels', async () => {
    const card = await readSource('resources/components/NetworkChannelCard.stx')
    expect(card).toContain('role="status" aria-live="polite" x-show="message() && !failed()"')
    expect(card).toContain('role="alert" x-show="message() && failed()"')

    const channels = await readSource('resources/components/WorkspaceChannels.stx')
    expect(channels).toContain('role="status" aria-live="polite" x-cloak x-show="oauthFeedback() && !oauthFailed()"')
    expect(channels).toContain('role="alert" x-cloak x-show="oauthFeedback() && oauthFailed()"')
    expect(channels).toContain(':ariaLabel="`${copy.copy}: ${app.label} ${copy.redirectAddress}`"')

    const settings = await readSource('resources/views/settings.stx')
    expect(settings).not.toContain('focus-within:outline-none')
    const css = await readSource('config/css.ts')
    expect(css).toContain('label.stx-mac-button:has(> input[type=\'file\'].sr-only:focus-visible)')
    expect(settings).toContain(':ariaLabel="`${removePasskeyLabel}: ${key.name}`"')
    expect(settings).not.toContain('data-ai-active>—<')
    expect(settings).not.toContain('charLimitText()">—<')
    expect(settings).not.toContain('state(\'—\')')
    expect(settings).not.toContain('charLimitText.set(\'—\')')
    expect(settings).not.toContain('if (!active) return \'—\'')

    const cleanup = await readSource('resources/components/WorkspaceCleanupControls.stx')
    expect(cleanup).not.toContain('} — ${')

    const xSession = await readSource('resources/components/XBrowserSession.stx')
    expect(xSession).toContain('await stxConfirm(copy.removeWarning')
    expect(settings).toContain('await stxConfirm(copy.removeKeyWarning')
  })

  test('English and Spanish locale strings avoid em-dashes and separator en-dashes', async () => {
    for (const file of ['locales/en.json', 'locales/es.json', 'locales/composer-compatibility/en.json', 'locales/composer-compatibility/es.json']) {
      const text = await readSource(file)
      expect(text).not.toMatch(/\u2014| \u2013 /)
    }
  })
})
