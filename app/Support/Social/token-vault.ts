/**
 * Network tokens are stored encrypted.
 *
 * A token is what lets Postline post as someone. Stored in the clear, a copy
 * of the database file, a backup or a stray query log is enough to post as
 * them. Sealed, the file alone is not: the key is the app key, which lives in
 * the environment (and, for the Mac app, outside the database file).
 *
 * A sealed value carries a marker in front of the ciphertext so the two forms
 * can always be told apart. That is what makes the upgrade safe: a row written
 * before this existed is still plain, `openToken` passes it through, and
 * `sealStoredTokens` in `identities.ts` rewrites it the first time the table
 * is touched.
 */
import process from 'node:process'
import { decrypt, encrypt } from '@stacksjs/security'
import { workspaceAccountErrors } from '../Localization/workspace'

const MARKER = 'enc:v1:'

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(MARKER)
}

function requireKey(): void {
  if (!String(process.env.APP_KEY || '').trim())
    throw new Error(workspaceAccountErrors.encryptionKeyMissing)
}

/** Seal a token for storage. Empty stays empty; an already sealed value is left as it is. */
export async function sealToken(value: string | null | undefined): Promise<string | null> {
  if (value === null || value === undefined || value === '')
    return null
  if (isSealed(value))
    return value

  requireKey()
  return `${MARKER}${await encrypt(value)}`
}

/** Read a stored token. A value written before tokens were sealed is returned as it is. */
export async function openToken(value: string | null | undefined): Promise<string | null> {
  if (value === null || value === undefined || value === '')
    return null
  if (!isSealed(value))
    return value

  requireKey()
  try {
    return await decrypt(value.slice(MARKER.length))
  }
  catch {
    // Returning unreadable ciphertext as a credential would send it to the provider.
    throw new Error(workspaceAccountErrors.savedCredentialUnreadable)
  }
}
