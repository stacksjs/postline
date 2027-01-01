import { POST_IMAGE_FORMATS } from '../../app/Support/Social/media-limits'

export interface ComposerImage {
  id: string
  file: File | null
  name: string
  alt: string
  preview?: string
  width?: number
  height?: number
  kept?: boolean
  video?: boolean
}

export const composerAttachmentTypes = [...POST_IMAGE_FORMATS, 'video/mp4', '.mp4'].join(',')
