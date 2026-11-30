export interface ComposerPreviewImage {
  id: string
  alt: string
  src: string
}

export function previewImageUrl(value: string): string {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : ''
  }
  catch {
    return ''
  }
}
