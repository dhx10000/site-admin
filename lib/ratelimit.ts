import 'server-only'

/**
 * Limits wrong passwords: after MAX_FAILURES within WINDOW for the same email or the same IP address,
 * logins are refused until the window has passed.
 *
 * Kept in the server's memory: it stops simple password guessing, but each Vercel instance counts
 * separately. For a hard limit, add a Vercel Firewall rate-limit rule on /api/login (see README).
 */
const MAX_FAILURES = 5
const WINDOW_MS = 15 * 60 * 1000

const failures = new Map<string, number[]>()

function recent(key: string, now: number) {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS)
  if (list.length) failures.set(key, list)
  else failures.delete(key)
  return list
}

export function isLocked(keys: string[], now = Date.now()) {
  return keys.some((k) => recent(k, now).length >= MAX_FAILURES)
}

export function recordFailure(keys: string[], now = Date.now()) {
  for (const k of keys) failures.set(k, [...recent(k, now), now])
  if (failures.size > 10_000) failures.clear()
}

export function clearFailures(keys: string[]) {
  for (const k of keys) failures.delete(k)
}
