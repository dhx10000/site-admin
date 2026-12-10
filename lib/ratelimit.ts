import 'server-only'

import {hasStore, key, redis, transaction} from './store'

/**
 * Limits wrong passwords: after MAX_FAILURES within WINDOW for the same email or the same IP address,
 * logins are refused until the window has passed.
 *
 * Counted in the database when there is one (all server instances share it), else in this instance's memory.
 */
const MAX_FAILURES = 5
const WINDOW_S = 15 * 60

const memory = new Map<string, number[]>()

function recent(k: string, now: number) {
  const list = (memory.get(k) ?? []).filter((t) => now - t < WINDOW_S * 1000)
  if (list.length) memory.set(k, list)
  else memory.delete(k)
  return list
}

const dbKey = (k: string) => key(`fail:${k}`)

export async function isLocked(keys: string[]) {
  if (hasStore()) {
    const counts = await redis<(string | null)[]>('MGET', ...keys.map(dbKey))
    return counts.some((c) => Number(c ?? 0) >= MAX_FAILURES)
  }
  const now = Date.now()
  return keys.some((k) => recent(k, now).length >= MAX_FAILURES)
}

export async function recordFailure(keys: string[]) {
  if (hasStore()) {
    // The window starts at the first failure (EXPIRE ... NX).
    await transaction(
      keys.flatMap((k) => [
        ['INCR', dbKey(k)],
        ['EXPIRE', dbKey(k), WINDOW_S, 'NX'],
      ]),
    )
    return
  }
  const now = Date.now()
  for (const k of keys) memory.set(k, [...recent(k, now), now])
  if (memory.size > 10_000) memory.clear()
}

export async function clearFailures(keys: string[]) {
  if (hasStore()) {
    // Only the email's count: other people behind the same IP keep theirs.
    const own = keys.filter((k) => !k.startsWith('ip:'))
    if (own.length) await redis('DEL', ...own.map(dbKey))
    return
  }
  for (const k of keys) memory.delete(k)
}

/** The keys a login attempt counts against. */
export function attemptKeys(request: Request, scope: string, email: string) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  return [`${scope}:${email.toLowerCase()}`, `ip:${ip}`]
}
