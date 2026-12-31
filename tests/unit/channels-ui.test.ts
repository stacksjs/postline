/**
 * Regression contract for the Settings > Channels card grid and buttons:
 * 3x3 card grid min-width, unified 36px/8px card CTAs, accessible danger
 * styling, reduced-motion guardrails, and shared workspace hugeicons.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '../..')
const channelsCss = readFileSync(join(root, 'resources/components/channels.css'), 'utf8')
const channelCard = readFileSync(join(root, 'resources/components/NetworkChannelCard.stx'), 'utf8')

describe('Settings > Channels card grid and button styling', () => {
  test('uses a 3x3 card grid and tactile 36px rounded-rectangle card CTAs', () => {
    expect(channelsCss).toContain('[data-channels-loading], [data-publishing-channels] { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }')
    expect(channelsCss).toMatch(/\.ws-mac-action,\s*\[data-channel\]\s*\.stx-mac-button-full\s*\{[^}]*min-height:\s*36px;[^}]*height:\s*36px;[^}]*border-radius:\s*8px;/)
    expect(channelsCss).toMatch(/\[data-channel-accounts\]\s*\.stx-mac-button\s*\{[^}]*height:\s*28px;[^}]*border-radius:\s*7px;/)
    expect(channelsCss).toMatch(/\[data-workspace-channels\]\s*\.stx-mac-button\s*\{[^}]*height:\s*30px;[^}]*border-radius:\s*8px;/)
  })

  test('styles primary, recessed disabled, and high-contrast destructive controls with reduced-motion guardrails', () => {
    expect(channelsCss).toContain("[data-workspace-channels] .stx-mac-button[data-intent='primary']")
    expect(channelsCss).toContain("[data-workspace-channels] .stx-mac-button[data-intent='destructive']")
    expect(channelsCss).toContain('color: light-dark(#b91c1c, #fca5a5)')
    expect(channelsCss).toContain('[data-channel] .ws-ch-connect:disabled')
    expect(channelsCss).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('renders connected accounts in a single aligned row with avatar, subline, and compact X disconnect button', () => {
    expect(channelCard).toContain('ws-ch-account-main')
    expect(channelCard).toContain('ws-ch-avatar')
    expect(channelCard).toContain('ws-ch-disconnect')
    expect(channelCard).toContain('i-hugeicons-cancel-01')
    expect(channelCard).toContain('iconOnly="true"')
    expect(channelsCss).toContain('.ws-ch-account-main { display: flex; align-items: center; justify-content: space-between;')
    expect(channelsCss).toContain('[data-workspace-channels] [data-channel-accounts] .stx-mac-button.ws-ch-disconnect { flex-shrink: 0; width: 28px; padding: 0;')
    expect(channelsCss).toContain('.ws-ch-account { display: grid;')
  })

  test('uses shared workspace hugeicons on channel actions with no raw SVG or em-dashes', () => {
    expect(channelCard).toContain('i-hugeicons-square-arrow-up-right-02')
    expect(channelCard).toContain('i-hugeicons-link-02')
    expect(channelCard).toContain('i-hugeicons-arrow-down-01')
    expect(channelCard).toContain('i-hugeicons-arrow-right-01')
    expect(channelCard).not.toContain('<svg')
    expect(`${channelsCss}\n${channelCard}`).not.toMatch(/[\u2013\u2014]/)
  })
})
