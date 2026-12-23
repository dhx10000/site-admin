import 'server-only'
import {createHash, randomBytes} from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'

import {hashPassword} from './auth'
import {
  type Customer,
  type StoredCustomer,
  adminEmails,
  customers,
  defaultGithubToken,
  forgetCustomers,
  fromStored,
  storedCustomers,
} from './config'
import {checkBuiltSite, checkRepo, looksBuilt} from './github'
import {ending, seal} from './secrets'
import {getJSON, key, redis, transaction} from './store'

/** Errors the admin page explains. */
export class AdminError extends Error {}

// ---------- one-time "set your password" links ----------

const LINK_DAYS = 7
type Invite = {kind: 'customer' | 'staff'; id: string}

const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/** A new link for a customer or staff member; any earlier unused link for them stops working. */
export async function createLink(kind: Invite['kind'], id: string, origin: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const ttl = LINK_DAYS * 24 * 60 * 60
  const previous = await redis<string | null>('GET', key(`invite-of:${kind}:${id}`))
  await transaction([
    ...(previous ? [['DEL', key(`invite:${previous}`)]] : []),
    // Only the digest is stored: a database leak does not reveal usable links.
    ['SET', key(`invite:${digest(token)}`), JSON.stringify({kind, id} satisfies Invite), 'EX', ttl],
    ['SET', key(`invite-of:${kind}:${id}`), digest(token), 'EX', ttl],
  ])
  return `${origin}/welcome/${token}`
}

export const readLink = (token: string) => getJSON<Invite>(`invite:${digest(token)}`)

/** Sets the password and uses up the link. Returns who it was for, or null if the link is no longer valid. */
export async function redeemLink(token: string, password: string): Promise<Invite | null> {
  const raw = await redis<string | null>('GETDEL', key(`invite:${digest(token)}`))
  if (!raw) return null
  const invite = JSON.parse(raw) as Invite
  await redis('DEL', key(`invite-of:${invite.kind}:${invite.id}`))
  const passwordHash = hashPassword(password)
  const passwordChangedAt = Date.now()
  if (invite.kind === 'staff') {
    if (!adminEmails().includes(invite.id)) return null
    await redis('SET', key(`admin:${invite.id}`), JSON.stringify({email: invite.id, passwordHash, passwordChangedAt}))
    return invite
  }
  const stored = await getJSON<StoredCustomer>(`customer:${invite.id}`)
  if (!stored) return null
  await saveStored({...stored, passwordHash, passwordChangedAt})
  return invite
}

/** First staff password, with ADMIN_SETUP_CODE. Only while that person has no password yet. */
export async function setupStaff(email: string, password: string) {
  const record = JSON.stringify({email, passwordHash: hashPassword(password), passwordChangedAt: Date.now()})
  const created = await redis<string | null>('SET', key(`admin:${email}`), record, 'NX')
  return created === 'OK'
}

// ---------- customers ----------

/** What the admin page shows: never the keys themselves. */
export type CustomerView = {
  id: string
  name: string
  email: string
  repo: string
  branch: string
  liveUrl: string
  lang: 'en' | 'pl'
  source: Customer['source']
  hasPassword: boolean
  githubToken: string | null
  anthropicKey: string | null
  siteKind: 'static' | 'built'
  previewUrl: string
  vercelBypass: string | null
}

export const view = (c: Customer): CustomerView => ({
  id: c.id,
  name: c.name,
  email: c.email,
  repo: c.repo,
  branch: c.branch || 'main',
  liveUrl: c.liveUrl ?? '',
  lang: c.lang ?? 'en',
  source: c.source,
  hasPassword: Boolean(c.passwordHash),
  githubToken: c.source === 'settings' ? (c.githubTokenEnv ?? null) : ending(c.githubToken),
  anthropicKey: c.source === 'settings' ? (c.anthropicKeyEnv ?? null) : ending(c.anthropicKey),
  siteKind: c.siteKind ?? 'static',
  previewUrl: c.previewUrl ?? '',
  vercelBypass: ending(c.vercelBypass),
})

export async function listCustomers(): Promise<CustomerView[]> {
  forgetCustomers()
  return (await customers()).map(view)
}

async function saveStored(s: StoredCustomer) {
  await transaction([
    ['SET', key(`customer:${s.id}`), JSON.stringify(s)],
    ['SADD', key('customers'), s.id],
  ])
  forgetCustomers()
}

export type CustomerInput = {
  name?: string
  email?: string
  repo?: string
  branch?: string
  liveUrl?: string
  lang?: string
  /** Empty: keep the saved one (or use the default). */
  githubToken?: string
  anthropicKey?: string
  /** Remove the customer's own key and use the default again. */
  clearGithubToken?: boolean
  clearAnthropicKey?: boolean
  /** 'static' (plain files) or 'built' (Vercel builds it). */
  siteKind?: string
  /** Built sites: the draft preview's address, if it can't be worked out. */
  previewUrl?: string
  /** Built sites: Vercel's Protection Bypass for Automation secret. Empty: keep the saved one. */
  vercelBypass?: string
  clearVercelBypass?: boolean
}

const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

async function anthropicKeyWorks(apiKey: string) {
  try {
    await new Anthropic({apiKey}).models.list({limit: 1})
    return true
  } catch (error) {
    // Only a refused key counts as wrong; if the service is unreachable, don't block saving.
    const status = (error as {status?: number}).status
    return status !== 401 && status !== 403
  }
}

/** Creates (no id) or updates a customer after checking that the site and keys work. */
export async function saveCustomer(input: CustomerInput, id?: string): Promise<CustomerView> {
  const existing = id ? (await storedCustomers()).find((s) => s.id === id) : undefined
  if (id && !existing) throw new AdminError('not-found')

  const name = text(input.name)
  const email = text(input.email).toLowerCase()
  const repo = text(input.repo)
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/$/, '')
  const branch = text(input.branch) || 'main'
  const liveUrl = text(input.liveUrl, 300)
  const lang = input.lang === 'pl' ? 'pl' : 'en'
  if (!name) throw new AdminError('name-missing')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AdminError('email-invalid')
  if (liveUrl && !/^https:\/\/[^\s/]+/.test(liveUrl)) throw new AdminError('url-invalid')

  const others = (await customers()).filter((c) => c.id !== id)
  if (others.some((c) => c.email.toLowerCase() === email)) throw new AdminError('email-taken')
  if (others.some((c) => c.repo.toLowerCase() === repo.toLowerCase())) throw new AdminError('repo-taken')

  const current = existing ? fromStored(existing) : undefined
  const githubToken = text(input.githubToken, 500) || (input.clearGithubToken ? '' : current?.githubToken || '')
  const anthropicKey = text(input.anthropicKey, 500) || (input.clearAnthropicKey ? '' : current?.anthropicKey || '')

  const token = githubToken || defaultGithubToken()
  const repoProblem = await checkRepo(repo, branch, token)
  if (repoProblem) throw new AdminError(repoProblem)

  const siteKind = input.siteKind === 'built' ? 'built' : 'static'
  const previewUrl = text(input.previewUrl, 300).replace(/\/+$/, '')
  const vercelBypass = text(input.vercelBypass, 200) || (input.clearVercelBypass ? '' : current?.vercelBypass || '')
  if (siteKind === 'static' && (await looksBuilt(repo, branch, token))) throw new AdminError('looks-built')
  if (siteKind === 'built') {
    if (!liveUrl) throw new AdminError('live-url-needed')
    if (previewUrl && !/^https:\/\/[^\s/]+$/.test(previewUrl)) throw new AdminError('preview-url-invalid')
    if (!(await checkBuiltSite(repo, branch, token)).canReadBuilds) throw new AdminError('github-statuses')
  }
  if (text(input.anthropicKey, 500) && !(await anthropicKeyWorks(anthropicKey))) throw new AdminError('ai-key-invalid')

  const stored: StoredCustomer = {
    id:
      existing?.id ??
      `${
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 24) || 'site'
      }-${randomBytes(3).toString('hex')}`,
    name,
    email,
    repo,
    branch,
    liveUrl: liveUrl || undefined,
    lang,
    siteKind,
    previewUrl: siteKind === 'built' && previewUrl ? previewUrl : undefined,
    vercelBypassSealed: siteKind === 'built' && vercelBypass ? seal(vercelBypass) : undefined,
    passwordHash: existing?.passwordHash,
    passwordChangedAt: existing?.passwordChangedAt,
    createdAt: existing?.createdAt ?? Date.now(),
    githubTokenSealed: githubToken ? seal(githubToken) : undefined,
    anthropicKeySealed: anthropicKey ? seal(anthropicKey) : undefined,
  }
  await saveStored(stored)
  return view(fromStored(stored))
}

/** Removes the customer's access to the editor. Their website and its files are not touched. */
export async function removeCustomer(id: string) {
  const previous = await redis<string | null>('GET', key(`invite-of:customer:${id}`))
  const removed = await transaction([
    ['DEL', key(`customer:${id}`)],
    ['SREM', key('customers'), id],
    ['DEL', key(`invite-of:customer:${id}`)],
    ...(previous ? [['DEL', key(`invite:${previous}`)]] : []),
  ])
  forgetCustomers()
  if (!removed[0]) throw new AdminError('not-found')
}

export async function isStoredCustomer(id: string) {
  return Boolean(await getJSON<StoredCustomer>(`customer:${id}`))
}

export async function staffList() {
  return Promise.all(
    adminEmails().map(async (email) => ({email, hasPassword: Boolean(await getJSON(`admin:${email}`))})),
  )
}
