import { settledConfigSource } from '@stacksjs/config'
import { assertClean, isMalwareRefusal } from '@stacksjs/malware'
import { workspaceLocale } from '../Localization/workspace'
import { composerMediaText } from './media-messages'
import { readImagesInput } from './image-input'
import { readVideoInput } from './video-input'

const text = composerMediaText(workspaceLocale)

/**
 * Every uploaded image and video a post carries, read, vetted and malware
 * scanned. The one entry point for media before the queue or a publisher sees
 * it (stacksjs/postline#47): a refused file never reaches storage, a network,
 * or a retry. The scanner's signature is logged by `@stacksjs/malware` and
 * quarantined there; the person sees a neutral message.
 */
export async function readPostAttachments(request: Parameters<typeof readImagesInput>[0] & Parameters<typeof readVideoInput>[0]) {
  const video = await readVideoInput(request)
  if (!video.ok) return video
  const images = await readImagesInput(request)
  if (!images.ok) return images
  if (video.video && images.images.length)
    return { ok: false as const, error: text('mixedAttachments') }

  const uploads = [
    ...images.images.flatMap(image => image.bytes ? [image.bytes] : []),
    ...(video.video?.bytes ? [video.video.bytes] : []),
  ]
  // The scanner reads asynchronous Stacks config. Wait before the first
  // upload so an explicitly configured daemon cannot be skipped at startup.
  if (uploads.length) await settledConfigSource()
  for (const bytes of uploads) {
    try {
      await assertClean(bytes, { surface: 'storage', context: { source: 'post-attachment' } })
    }
    catch (error) {
      if (!isMalwareRefusal(error)) throw error
      return { ok: false as const, error: text(error.code === 'MALWARE_DETECTED' ? 'malwareRejected' : 'malwareUnchecked') }
    }
  }

  return { ok: true as const, images: images.images, video: video.video }
}
