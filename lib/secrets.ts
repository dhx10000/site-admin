import 'server-only'
import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto'

import {sessionSecretText} from './config'

/**
 * API keys typed into the admin page are stored encrypted (AES-256-GCM) with a key derived from SESSION_SECRET.
 * Changing SESSION_SECRET makes them unreadable: the keys then have to be entered again.
 */
const dataKey = () => Buffer.from(hkdfSync('sha256', sessionSecretText(), 'site-admin', 'stored-secrets', 32))

export function seal(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', dataKey(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return `v1.${iv.toString('base64url')}.${data.toString('base64url')}`
}

export function unseal(sealed: string): string | undefined {
  try {
    const [v, iv, rest] = sealed.split('.')
    if (v !== 'v1') return undefined
    const data = Buffer.from(rest, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(data.subarray(-16))
    return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString('utf8')
  } catch {
    return undefined
  }
}

/** "…ab12", to show which key is saved without showing it. */
export const ending = (secret?: string) => (secret ? `…${secret.slice(-4)}` : null)
