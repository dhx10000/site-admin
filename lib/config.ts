import 'server-only'

/**
 * Customers are configured in the CUSTOMERS environment variable (JSON array).
 * See README.md for the format and `npm run hash-password` for password hashes.
 */
export type Customer = {
  id: string
  name: string
  email: string
  passwordHash: string
  /** GitHub repository of the customer's website, "owner/name". */
  repo: string
  /** Branch that Vercel deploys as the live site. Default: main. */
  branch?: string
  /** The live website, shown as "View live site". */
  liveUrl?: string
  /** Name of the env var holding this customer's Anthropic API key. Default: ANTHROPIC_API_KEY. */
  anthropicKeyEnv?: string
}

export const DRAFT_BRANCH = 'ai-draft'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

let cached: Customer[] | null = null

export function customers(): Customer[] {
  if (cached) return cached
  const parsed = JSON.parse(required('CUSTOMERS')) as Customer[]
  if (!Array.isArray(parsed)) throw new Error('CUSTOMERS must be a JSON array')
  for (const c of parsed) {
    if (!c.id || !c.email || !c.passwordHash || !c.repo?.includes('/')) {
      throw new Error(`CUSTOMERS entry ${JSON.stringify(c.id)} needs id, email, passwordHash and repo`)
    }
  }
  cached = parsed
  return parsed
}

export function customerById(id: string): Customer | undefined {
  return customers().find((c) => c.id === id)
}

export function customerByEmail(email: string): Customer | undefined {
  const e = email.trim().toLowerCase()
  return customers().find((c) => c.email.toLowerCase() === e)
}

export const liveBranch = (c: Customer) => c.branch || 'main'

export function anthropicKey(c: Customer): string {
  return required(c.anthropicKeyEnv || 'ANTHROPIC_API_KEY')
}

export const githubToken = () => required('GITHUB_TOKEN')
export const sessionSecret = () => new TextEncoder().encode(required('SESSION_SECRET'))
export const model = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5'
