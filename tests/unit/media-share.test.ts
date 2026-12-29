import { describe, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'
import { workspaceLocale } from '../../app/Support/Localization/workspace'
import * as imageFit from '../../app/Support/Social/image-fit'
import { openMediaShare } from '../../app/Support/Social/media-share'
import * as uploads from '../../app/Support/Social/uploads'

const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 7])
const spanish = workspaceLocale === 'es'

/** A stand-in for the tunnel: the "public" address is the local port itself. */
function localOpener(log: string[]) {
  return async (port: number) => {
    log.push(`open ${port}`)
    return { url: `http://127.0.0.1:${port}`, close: async () => { log.push('close') } }
  }
}

describe('whether an address can be reached from the internet', () => {
  test('local names and private addresses cannot', () => {
    for (const base of ['postline.localhost', 'http://localhost:3008', 'https://app.test', 'mac.local', 'http://192.168.1.20', '10.0.0.5', '127.0.0.1:3000', 'intranet', 'https://[::1]:8443', ''])
      expect(uploads.isPublicBase(base)).toBe(false)
  })

  test('a public name or address can', () => {
    for (const base of ['postline.example.org', 'https://media.postline.app', '203.0.113.9'.replace('203.0.113.9', '8.8.8.8')])
      expect(uploads.isPublicBase(base)).toBe(true)
  })
})

describe('a temporary link for an image', () => {
  test('serves exactly the shared images, under a random path, until it is closed', async () => {
    const log: string[] = []
    const share = await openMediaShare([{ bytes: png, mimeType: 'image/png' }, { bytes: new Uint8Array([0xFF, 0xD8, 0xFF]), mimeType: 'image/jpeg' }], localOpener(log))

    expect(share.urls).toHaveLength(2)
    expect(share.urls[0]).toMatch(/\/[0-9a-f]{32}\/1-[0-9a-f]{8}\.png$/)
    const first = await fetch(share.urls[0]!)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toBe('image/png')
    expect(first.headers.get('x-content-type-options')).toBe('nosniff')
    expect(first.headers.get('content-disposition')).toBe('inline')
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(png)

    // Nothing else is served: not a guessed name, not the bare token, not the root.
    const base = new URL(share.urls[0]!)
    for (const path of ['/', base.pathname.split('/').slice(0, 2).join('/'), base.pathname.replace('1-', '9-'), '/api/postline/queue'])
      expect((await fetch(new URL(path, base))).status).toBe(404)
    expect((await fetch(share.urls[0]!, { method: 'POST' })).status).toBe(404)

    await share.close()
    expect(log).toEqual([`open ${base.port}`, 'close'])
    await expect(fetch(share.urls[0]!)).rejects.toThrow()
  })

  test('refuses non-image or SVG MIME types before opening a tunnel', async () => {
    const log: string[] = []
    for (const mimeType of ['image/svg+xml', 'text/html', 'application/javascript', '']) {
      await expect(openMediaShare([{ bytes: png, mimeType }], localOpener(log))).rejects.toThrow(/JPEG, PNG, WebP, and GIF/)
    }
    expect(log).toEqual([])
  })

  test('a tunnel that will not open leaves nothing running and says why', async () => {
    let port = 0
    const failing = async (p: number) => {
      port = p
      throw new Error('relay unreachable')
    }
    await expect(openMediaShare([{ bytes: png, mimeType: 'image/png' }], failing)).rejects.toThrow(spanish
      ? 'Postline no pudo abrir un enlace temporal para la imagen: relay unreachable'
      : 'Postline could not open a temporary link for the image: relay unreachable')
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow()
  })
})

describe('at publish, for a network that fetches images from an address', () => {
  async function postWithImage(): Promise<number> {
    const { db } = await import('@stacksjs/database')
    const uuid = crypto.randomUUID()
    await (db as any).insertInto('posts').values({ uuid, title: 'share', body: 'share', status: 'draft', source: 'composer', timezone: 'UTC' }).execute()
    return Number((await (db as any).selectFrom('posts').select(['id']).where('uuid', '=', uuid).executeTakeFirstOrThrow()).id)
  }

  function instagram(seen: Array<string | undefined>) {
    return {
      async publishToPost(post: { id: number }, content: any) {
        // What Instagram would do: fetch the image from the address it was given.
        const url = content?.media?.[0]?.url
        seen.push(url)
        const response = url ? await fetch(url) : null
        const ok = Boolean(response?.ok)
        return { provider: 'instagram', ok, target: 'instagram', ...(ok ? {} : { error: 'could not fetch' }) }
      },
    }
  }

  test('a failed conversion removes a temporary converted image already written by a sibling', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const seen: Array<string | undefined> = []
    const service = new CrosspostService({ instagram: instagram(seen) } as never)
    const written = Promise.withResolvers<void>()
    const filename = `tmp-${crypto.randomUUID()}.jpeg`
    const path = join(uploads.MEDIA_DIR, filename)
    const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF])
    const failed = new Error('fixture conversion refused')
    const persist = spyOn(uploads, 'persistTempMedia').mockImplementation(async (bytes) => {
      try {
        await Bun.write(path, bytes)
        written.resolve()
        return { filename, url: 'https://postline.example.org/api/postline/media/fixture' }
      }
      catch (error) {
        written.reject(error)
        throw error
      }
    })
    const fit = spyOn(imageFit, 'fitImage').mockImplementation(async ({ mimeType }) => {
      if (mimeType === 'image/png') return { bytes: jpeg, mimeType: 'image/jpeg', changed: true }
      await written.promise
      throw failed
    })
    try {
      const [result] = await service.publishExisting({ id: await postWithImage(), body: 'share' }, ['instagram'], {
        media: [{ bytes: png, mimeType: 'image/png' }, { bytes: new Uint8Array([71, 73, 70]), mimeType: 'image/gif' }],
      })
      expect(result).toMatchObject({ ok: false, error: failed.message })
      expect(persist).toHaveBeenCalledTimes(1)
      expect(seen).toEqual([])
      expect(await Bun.file(path).exists()).toBe(false)
    }
    finally {
      fit.mockRestore()
      persist.mockRestore()
      await uploads.removeTempMedia(filename)
    }
  })

  test('with sharing allowed, the image goes out through a temporary link that is closed afterwards', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const log: string[] = []
    const seen: Array<string | undefined> = []
    const service = new CrosspostService({ instagram: instagram(seen) } as never, (images) => openMediaShare(images, localOpener(log)), async () => true)

    const [result] = await service.publishExisting({ id: await postWithImage(), body: 'share' }, [{ provider: 'instagram', identityId: null }] as never, { media: [{ bytes: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1]), mimeType: 'image/jpeg' }] })

    expect(result!.ok).toBe(true)
    expect(seen[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\//)
    expect(log.at(-1)).toBe('close')
    await expect(fetch(seen[0]!)).rejects.toThrow()
  })

  test('a relay shutdown failure preserves the confirmed publication and stops serving the image', async () => {
    const { db } = await import('@stacksjs/database')
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const seen: Array<string | undefined> = []
    const close = async () => { throw new Error('fixture relay disconnected') }
    const service = new CrosspostService({ instagram: instagram(seen) } as never, images => openMediaShare(images, async port => ({
      url: `http://127.0.0.1:${port}`,
      close,
    })), async () => true)

    const published = await service.publish('published despite relay timeout', ['instagram'], {
      media: [{ bytes: new Uint8Array([0xFF, 0xD8, 0xFF]), mimeType: 'image/jpeg' }],
    })
    expect(published.results).toMatchObject([{ provider: 'instagram', ok: true }])
    expect(await db.selectFrom('posts').select('status').where('id', '=', published.postId).executeTakeFirst())
      .toEqual({ status: 'published' })
    expect(seen).toHaveLength(1)
    await expect(fetch(seen[0]!)).rejects.toThrow()
  })

  test('without it, the post is refused with both fixes named, and nothing is opened', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const log: string[] = []
    const seen: Array<string | undefined> = []
    const service = new CrosspostService({ instagram: instagram(seen) } as never, (images) => openMediaShare(images, localOpener(log)), async () => false)

    const [result] = await service.publishExisting({ id: await postWithImage(), body: 'share' }, [{ provider: 'instagram', identityId: null }] as never, { media: [{ bytes: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1]), mimeType: 'image/jpeg' }] })

    expect(result!.ok).toBe(false)
    expect(result!.error).toContain(spanish ? 'Compartir imágenes mediante un enlace temporal' : 'Share images through a temporary link')
    expect(result!.error).toContain(spanish ? 'dirección web pública' : 'public web address')
    expect(result!.error).not.toMatch(/\b[A-Z]+_[A-Z_]{3,}\b/)
    expect(result!.retry).toEqual({ kind: 'permanent' })
    expect(seen).toEqual([])
    expect(log).toEqual([])
  })

  test('Instagram explains a missing image in the workspace language', async () => {
    const { instagram } = await import('../../app/Services/Social/InstagramService')
    const result = await instagram.publishToPost({ id: await postWithImage(), body: 'share' })

    expect(result.error).toBe(spanish
      ? 'Instagram requiere una imagen. Añade la URL de una imagen.'
      : 'Instagram requires an image — add an image URL.')
  })

  test('a refused temporary link preserves the relay error and localizes the recovery advice', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const seen: Array<string | undefined> = []
    const service = new CrosspostService({ instagram: instagram(seen) } as never, async () => { throw new Error('relay unreachable') }, async () => true)

    const [result] = await service.publishExisting({ id: await postWithImage(), body: 'share' }, ['instagram'], {
      media: [{ bytes: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1]), mimeType: 'image/jpeg' }],
    })

    expect(result?.error).toContain(spanish ? 'relay unreachable Vuelve a intentarlo' : 'relay unreachable Try again')
    expect(seen).toEqual([])
  })

  test('an image that already has a public address needs no link', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const log: string[] = []
    const seen: Array<string | undefined> = []
    const passthrough = {
      async publishToPost(_post: unknown, content: any) {
        seen.push(content?.media?.[0]?.url)
        return { provider: 'instagram', ok: true, target: 'instagram' }
      },
    }
    const service = new CrosspostService({ instagram: passthrough } as never, (images) => openMediaShare(images, localOpener(log)), async () => false)
    await service.publishExisting({ id: await postWithImage(), body: 'share' }, [{ provider: 'instagram', identityId: null }] as never, { media: [{ url: 'https://media.example.org/a.jpg' }] })
    expect(seen).toEqual(['https://media.example.org/a.jpg'])
    expect(log).toEqual([])
  })
})
