import 'server-only'

/**
 * A tiny client for Upstash Redis' REST API (added from Vercel → Storage; Vercel sets the variables).
 * Keys are prefixed with the Vercel environment, so Preview deployments never see Production's customers.
 */
type Arg = string | number

const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN

export const hasStore = () => Boolean(url() && token())

/** "production:", "preview:", "development:" or "local:" */
export const key = (name: string) => `${process.env.VERCEL_ENV || 'local'}:${name}`

async function call(path: string, body: unknown) {
  if (!hasStore()) throw new Error('no-database')
  const res = await fetch(`${url()}${path}`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    cache: 'no-store',
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(`Database error ${res.status}: ${JSON.stringify(data)}`)
  return data
}

export async function redis<T = unknown>(...command: Arg[]): Promise<T> {
  const data = (await call('', command)) as {result?: T; error?: string}
  if (data.error) throw new Error(`Database error: ${data.error}`)
  return data.result as T
}

/** Several commands in one request, run together (MULTI/EXEC). */
export async function transaction(commands: Arg[][]): Promise<unknown[]> {
  const data = (await call('/multi-exec', commands)) as {result?: unknown; error?: string}[]
  const failed = data.find((d) => d.error)
  if (failed) throw new Error(`Database error: ${failed.error}`)
  return data.map((d) => d.result)
}

export async function getJSON<T>(name: string): Promise<T | null> {
  const raw = await redis<string | null>('GET', key(name))
  return raw ? (JSON.parse(raw) as T) : null
}
