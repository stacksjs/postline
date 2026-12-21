import { expect, test } from 'bun:test'
import { composerCalendarTime, composerSubmitCopy, postForm, prepareQueuedEdit, publishingNotice, summarizePublish } from '../../resources/assets/scripts/composer-submit'
import { composerTargets } from '../../resources/functions/composer-targets'

test('a calendar link starts the Composer at nine in the workspace time zone', () => {
  expect(composerCalendarTime('2026-07-17', 'America/Los_Angeles')).toBe('2026-07-17T16:00:00.000Z')
  expect(composerCalendarTime('2026-01-17', 'America/Los_Angeles')).toBe('2026-01-17T17:00:00.000Z')
  expect(composerCalendarTime('2026-02-30', 'America/Los_Angeles')).toBeNull()
})

test('queue edits explicitly remove old media and clear saved overrides', () => {
  const form = postForm({
    text: 'New text',
    providers: ['mastodon:5'],
    options: { mastodon_spoiler: '', linkedin_first_comment: '' },
  }, { id: 12, nextSlot: false, removeMedia: true })

  expect(Object.fromEntries(form)).toEqual({
    text: 'New text',
    providers: 'mastodon:5',
    id: '12',
    remove_media: '1',
    variants: '{}',
    mastodon_spoiler: '',
    linkedin_first_comment: '',
  })
})

test('restores the saved account, schedule, options, and image when opening a queued edit', () => {
  const targets = composerTargets([{
    provider: 'mastodon', connected: true, canPublish: true, authStatus: 'connected', handle: '@author@example.org', characterLimit: 500,
  }])
  const edit = prepareQueuedEdit({
    id: 12, status: 'scheduled', text: 'First', title: null, scheduledAt: '2026-12-01 14:00:00',
    providers: ['mastodon'], targets: ['mastodon', 'mastodon', 'mastodon:99'], external: null, image: null,
    images: [{ kind: 'file', url: null, altText: 'Caption', previewUrl: '/media/first.png' }],
    video: null, variants: { mastodon: 'Alternative' }, thread: null,
    options: { language: 'es', mastodon: { visibility: 'unlisted', spoilerText: 'Aviso', quote: 'https://social.example.org/posts/one' } },
  }, targets, {
    pollChoices: '', pollMinutes: '60', pollMultiple: false, pollHideTotals: false, mastodonQuote: '', blueskyQuote: '', blueskyLabels: '',
    blogAccess: 'free', blogTags: '', blogSendNewsletter: false,
    redditSubreddit: '', redditKind: 'self', redditUrl: '', redditFlairId: '', redditFlairText: '', redditNsfw: false, redditSpoiler: false,
  }, 'es')

  expect(edit.selected).toEqual(['mastodon'])
  expect(edit.schedule).toBe('2026-12-01T14:00:00.000Z')
  expect(edit.variants).toEqual({ mastodon: { text: 'Alternative', shared: 'First' } })
  expect(edit.previews).toEqual([{ id: 'saved-0', src: '/media/first.png', alt: 'Caption' }])
  expect(edit.networkFields.mastodonQuote).toBe('https://social.example.org/posts/one')
  expect([edit.language, edit.visibility, edit.spoiler]).toEqual(['es', 'unlisted', 'Aviso'])
})

test('queueing at the next slot sends new attachments and their alt text', () => {
  const file = new File(['fixture'], 'photo.png', { type: 'image/png' })
  const form = postForm({
    text: 'First',
    thread: ['First', 'Second'],
    providers: ['linkedin:1', 'bluesky:2'],
    imageFiles: [{ file, alt: 'The author' }],
    options: { linkedin_first_comment: 'Read more', bluesky_labels: '["graphic-media"]' },
  }, { id: 12, scheduledAt: '2026-12-01 14:00:00', nextSlot: true, removeMedia: true })

  expect(form.get('thread')).toBe('["First","Second"]')
  expect(form.get('next_slot')).toBe('1')
  expect(form.has('scheduled_at')).toBe(false)
  expect(form.has('remove_media')).toBe(false)
  expect(form.get('images')).toBeInstanceOf(File)
  expect(form.get('image_alts')).toBe('["The author"]')
  expect(form.get('linkedin_first_comment')).toBe('Read more')
  expect(form.get('bluesky_labels')).toBe('["graphic-media"]')
})

test('submission feedback uses the workspace locale and keeps provider details', () => {
  const copy = composerSubmitCopy('es')
  expect(publishingNotice(2, 'Bluesky', copy)).toBe('Publicando 2 publicaciones en Bluesky…')
  const result = summarizePublish([
    { provider: 'Bluesky', ok: true, url: 'https://bsky.app/profile/example.test/post/one' },
    { provider: 'Mastodon', ok: false },
  ], 1, 'Bluesky, Mastodon', provider => provider, copy)
  expect(result.notice).toEqual({ title: 'Publicación parcial', tone: 'info', text: 'Se publicó en algunos canales. Mastodon: error' })
  expect(result.lastUrl).toBe('https://bsky.app/profile/example.test/post/one')
})
