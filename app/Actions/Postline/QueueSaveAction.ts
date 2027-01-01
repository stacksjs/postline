import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceComposerErrors, workspaceLocale, workspaceText } from '../../Support/Localization/workspace'
import { providerLabel } from '../../../resources/functions/networks'
import { crosspostProviders } from '../../Services/Social/CrosspostService'
import { postQueue } from '../../Services/Social/QueueService'
import { parseTargets, targetKey } from '../../Support/Social/targets'
import { readPostAttachments } from '../../Support/Social/attachment-input'
import { incompatibleThreadProviders, mixesLongformAndSocial } from '../../Support/Social/channel-compatibility'
import { readPostOptions } from '../../Support/Social/post-options'
import { readThreadInput } from '../../Support/Social/threads'
import { UserFacingError } from '../../Support/Http/user-error'
import { parseVariantsField } from '../../Support/Social/variants'

export default new Action({
  name: 'Postline Queue Save',
  description: 'Save a post as a draft or schedule it for later publishing.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const text = String(request.get('text') || request.get('body') || '').trim()

    // Network names (`bluesky`) and/or account targets (`bluesky:12`).
    const providers = parseTargets(String(request.get('providers') || request.get('provider') || ''), crosspostProviders())
      .map(targetKey)
    if (mixesLongformAndSocial(providers))
      return response.json({ ok: false, error: workspaceComposerErrors.mixedChannelModes }, { status: 422 })

    const scheduledAt = String(request.get('scheduled_at') || '').trim() || null
    const title = String(request.get('title') || '').trim() || null

    const externalUri = String(request.get('external_uri') || '').trim()
    const externalTitle = String(request.get('external_title') || '').trim()
    const external = externalUri && externalTitle
      ? {
          uri: externalUri,
          title: externalTitle,
          description: String(request.get('external_description') || '').trim() || undefined,
        }
      : null

    const attachments = await readPostAttachments(request)
    if (!attachments.ok)
      return response.json({ ok: false, error: attachments.error }, { status: 422 })
    const images = attachments.images

    // Rejected rather than dropped: silently discarding the per-network text
    // would publish the shared body everywhere with no indication why.
    const parsedVariants = parseVariantsField(request.get('variants'))
    if (!parsedVariants.ok)
      return response.json({ ok: false, error: workspaceComposerErrors.invalidVariants }, { status: 422 })

    const readOptions = readPostOptions(key => request.get(key))
    if (!readOptions.ok)
      return response.json({ ok: false, error: readOptions.error }, { status: 422 })
    if (providers.some(spec => spec === 'mastodon' || spec.startsWith('mastodon:')) && readOptions.options?.mastodon?.poll && images.length > 0)
      return response.json({ ok: false, error: workspaceComposerErrors.mastodonPollWithImages }, { status: 422 })

    try {
      const texts = readThreadInput(request.get('thread'))
      if (texts && parsedVariants.variants) throw new UserFacingError(workspaceComposerErrors.variantsSingleOnly)
      if (texts && texts.length > 1) {
        const unthreadable = incompatibleThreadProviders(providers)
        if (unthreadable.length > 0) {
          const networks = new Intl.ListFormat(workspaceLocale).format(unthreadable.map(providerLabel))
          throw new UserFacingError(workspaceText('workspace.composerErrors.incompatibleThreadTargets', { networks }))
        }
      }
      const input = { text, providers, title, scheduledAt, external, images, video: attachments.video ?? undefined, options: readOptions.options, variants: parsedVariants.variants }
      const data = String(request.get('next_slot') || '') === '1'
        ? await postQueue.enqueueAtNextSlot({ ...input, texts: texts ?? undefined })
        : texts ? await postQueue.saveThread({ ...input, texts }) : await postQueue.save(input)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
