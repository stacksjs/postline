interface SettingsWindowBridge {
  open?: (options: Record<string, string | number | boolean>) => Promise<unknown>
  _call?: (action: 'getState' | 'loadURL', data: { url: string } | undefined, name: string) => Promise<unknown>
}

export async function openWorkspaceSettings(host: unknown, url: string, title: string): Promise<boolean> {
  const windowApi = (host as { window?: SettingsWindowBridge } | null)?.window
  if (!windowApi?.open) return false
  try {
    const name = 'settings'
    const current = new URL(url).search && await windowApi._call?.('getState', undefined, name).catch(() => null)
    await windowApi.open({
      name,
      url,
      title,
      width: 715,
      height: 640,
      minWidth: 715,
      minHeight: 420,
      titlebarHidden: true,
      chromeControls: false,
      persistentStorage: true,
    })
    if (current) await windowApi._call?.('loadURL', { url }, name)
    return true
  }
  catch {
    return false
  }
}
