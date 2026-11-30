import { requestJson } from '../../functions/postline-client'
import { removeXBrowserProfile, withXBrowserProfile } from '../../functions/x-browser-session'

interface ErasureMessages {
  deleteDataFailed: string
  openMacForErasure: string
  profileErasureBusy: string
  updateMacForErasure: string
}

export async function eraseWorkspace(confirmation: string, profile: string | string[] | null, host: unknown, copy: ErasureMessages): Promise<void> {
  const body = new FormData()
  body.set('confirmation', confirmation)
  const clear = () => requestJson('/api/postline/settings/delete-everything', { method: 'POST', body }, copy.deleteDataFailed)
  const profiles = (Array.isArray(profile) ? profile : profile ? [profile] : []).filter(Boolean)
  if (!profiles.length) {
    await clear()
    return
  }
  if (!host) throw new Error(copy.openMacForErasure)
  await withXBrowserProfile(async () => {
    for (const name of profiles) {
      const result = await removeXBrowserProfile(host, name)
      if (result === 'unsupported') throw new Error(copy.updateMacForErasure)
      if (result === 'busy') throw new Error(copy.profileErasureBusy)
    }
    body.set('removedTwitterProfile', profiles[0]!)
    body.set('removedTwitterProfiles', profiles.join(','))
    await clear()
  })
}
