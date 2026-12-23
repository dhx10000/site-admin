import 'server-only'

import {unseal} from './secrets'
import {getJSON, hasStore, key, redis} from './store'

/**
 * Customers come from two places:
 * - the admin page (/admin), saved in the database: the usual way;
 * - the CUSTOMERS environment variable (JSON array), read-only. See README.md.
 */
export type Customer = {
  id: string
  name: string
  email: string
  /** Missing until the customer has set a password with their link. */
  passwordHash?: string
  /** GitHub repository of the customer's website, "owner/name". */
  repo: string
  /** Branch that Vercel deploys as the live site. Default: main. */
  branch?: string
  /** The live website, shown as "View live site". */
  liveUrl?: string
  /** Language of the welcome page and message. */
  lang?: 'en' | 'pl'
  /** CUSTOMERS only: name of the env var holding this customer's Anthropic API key. Default: ANTHROPIC_API_KEY. */
  anthropicKeyEnv?: string
  /**
   * CUSTOMERS only: name of the env var holding a GitHub token for the repository. Default: GITHUB_TOKEN.
   * Use the token of the developer who owns the site: commits are saved under that person's name,
   * and Vercel only deploys commits from members of the team that hosts the site.
   */
  githubTokenEnv?: string
  /**
   * 'static' (default): plain files, shown in the preview as they are.
   * 'built': Vercel builds the site (React, Vite, Next…); the preview is Vercel's own preview of the draft.
   */
  siteKind?: 'static' | 'built'
  /** Built sites: the address of the draft branch's Vercel preview, when it can't be worked out. */
  previewUrl?: string
  /** Admin page only: the keys, decrypted (server only, never sent to a browser). */
  anthropicKey?: string
  githubToken?: string
  /**
   * Built sites: a Vercel "Protection Bypass for Automation" secret, so a protected preview can be shown.
   * Unlike the other keys it does reach the owner's browser (in the preview address).
   */
  vercelBypass?: string
  /** When the password was last set (ms); sessions from before that are signed out. */
  passwordChangedAt?: number
  createdAt?: number
  source: 'settings' | 'admin'
}

/** How a customer from the admin page is saved: keys encrypted. */
export type StoredCustomer = Omit<
  Customer,
  'anthropicKey' | 'githubToken' | 'vercelBypass' | 'source' | 'anthropicKeyEnv' | 'githubTokenEnv'
> & {
  anthropicKeySealed?: string
  githubTokenSealed?: string
  vercelBypassSealed?: string
}

export const DRAFT_BRANCH = 'ai-draft'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

let fromSettings: Customer[] | null = null

function settingsCustomers(): Customer[] {
  if (fromSettings) return fromSettings
  const raw = process.env.CUSTOMERS?.trim()
  const parsed = raw ? (JSON.parse(raw) as Customer[]) : []
  if (!Array.isArray(parsed)) throw new Error('CUSTOMERS must be a JSON array')
  for (const c of parsed) {
    if (!c.id || !c.email || !c.passwordHash || !c.repo?.includes('/')) {
      throw new Error(`CUSTOMERS entry ${JSON.stringify(c.id)} needs id, email, passwordHash and repo`)
    }
    c.source = 'settings'
  }
  fromSettings = parsed
  return parsed
}

export function fromStored(s: StoredCustomer): Customer {
  const {anthropicKeySealed, githubTokenSealed, vercelBypassSealed, ...rest} = s
  return {
    ...rest,
    anthropicKey: anthropicKeySealed ? unseal(anthropicKeySealed) : undefined,
    githubToken: githubTokenSealed ? unseal(githubTokenSealed) : undefined,
    vercelBypass: vercelBypassSealed ? unseal(vercelBypassSealed) : undefined,
    source: 'admin',
  }
}

export async function storedCustomers(): Promise<StoredCustomer[]> {
  if (!hasStore()) return []
  const ids = await redis<string[]>('SMEMBERS', key('customers'))
  if (!ids.length) return []
  const raw = await redis<(string | null)[]>('MGET', ...ids.map((id) => key(`customer:${id}`)))
  return raw.filter((r): r is string => Boolean(r)).map((r) => JSON.parse(r) as StoredCustomer)
}

// A short cache, so one editor request does not read the database for every GitHub call.
let cache: {at: number; list: Customer[]} | null = null
const CACHE_MS = 5_000

export function forgetCustomers() {
  cache = null
}

export async function customers(): Promise<Customer[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.list
  const list = [...settingsCustomers(), ...(await storedCustomers()).map(fromStored)]
  cache = {at: Date.now(), list}
  return list
}

export async function customerById(id: string): Promise<Customer | undefined> {
  const settings = settingsCustomers().find((c) => c.id === id)
  if (settings) return settings
  if (!hasStore()) return undefined
  // Always fresh: a removed customer or a new password must take effect at once.
  const stored = await getJSON<StoredCustomer>(`customer:${id}`)
  return stored ? fromStored(stored) : undefined
}

export async function customerByEmail(email: string): Promise<Customer | undefined> {
  const e = email.trim().toLowerCase()
  forgetCustomers()
  return (await customers()).find((c) => c.email.toLowerCase() === e)
}

export const liveBranch = (c: Customer) => c.branch || 'main'

export function anthropicKey(c: Customer): string {
  return c.anthropicKey || required(c.anthropicKeyEnv || 'ANTHROPIC_API_KEY')
}

export const defaultGithubToken = () => required('GITHUB_TOKEN')

/** The GitHub token for a repository: its customer's own token if configured, else GITHUB_TOKEN. */
export async function githubTokenFor(repo: string): Promise<string> {
  const owner = (await customers()).find((c) => c.repo.toLowerCase() === repo.toLowerCase())
  if (owner?.githubToken) return owner.githubToken
  return required(owner?.githubTokenEnv || 'GITHUB_TOKEN')
}

export const sessionSecretText = () => required('SESSION_SECRET')
export const sessionSecret = () => new TextEncoder().encode(sessionSecretText())
export const model = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5'

/** Emails allowed to use /admin (ADMIN_EMAILS, comma-separated). */
export const adminEmails = () =>
  (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
