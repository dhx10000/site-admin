import 'server-only'
import {randomBytes, scryptSync, timingSafeEqual} from 'node:crypto'
import {cookies} from 'next/headers'
import {SignJWT, jwtVerify} from 'jose'

import {type Customer, adminEmails, customerById, sessionSecret} from './config'
import {getJSON} from './store'

/** Website owners. (The name is historical: changing it would sign everyone out.) */
const OWNER_COOKIE = 'admin_session'
const OWNER_MAX_AGE = 60 * 60 * 24 * 30 // 30 days
/** Agency staff on /admin. */
const STAFF_COOKIE = 'agency_session'
const STAFF_MAX_AGE = 60 * 60 * 12 // 12 hours

export const MIN_PASSWORD = 10

/** Hash format: scrypt$<salt hex>$<hash hex>, same as `npm run hash-password`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 32).toString('hex')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'hex')
  const actual = scryptSync(password, Buffer.from(salt, 'hex'), expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** Same time spent for unknown emails, so they can't be told apart. */
const DUMMY_HASH = hashPassword(randomBytes(8).toString('hex'))
export const checkPassword = (password: string, stored?: string) =>
  verifyPassword(password, stored ?? DUMMY_HASH) && Boolean(stored)

async function setCookie(name: string, subject: string, audience: string, maxAge: number) {
  const token = await new SignJWT({})
    .setProtectedHeader({alg: 'HS256'})
    .setSubject(subject)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .sign(sessionSecret())
  ;(await cookies()).set(name, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
  })
}

export const startSession = (customer: Customer) => setCookie(OWNER_COOKIE, customer.id, 'owner', OWNER_MAX_AGE)

export async function endSession() {
  ;(await cookies()).delete(OWNER_COOKIE)
}

/** Signed out if the session started before the password was last changed. */
const startedBefore = (iat: number | undefined, changedAt?: number) =>
  Boolean(changedAt && (iat ?? 0) * 1000 + 1000 < changedAt)

/** The logged-in website owner, or null. */
export async function currentCustomer(): Promise<Customer | null> {
  const token = (await cookies()).get(OWNER_COOKIE)?.value
  if (!token) return null
  try {
    const {payload} = await jwtVerify(token, sessionSecret(), {algorithms: ['HS256']})
    // Sessions from before audiences existed have none; staff sessions are never accepted here.
    if (payload.aud !== undefined && payload.aud !== 'owner') return null
    const customer = payload.sub ? await customerById(payload.sub) : undefined
    if (!customer || startedBefore(payload.iat, customer.passwordChangedAt)) return null
    return customer
  } catch {
    return null
  }
}

export type Staff = {email: string; passwordHash: string; passwordChangedAt?: number}

export const staffRecord = (email: string) => getJSON<Staff>(`admin:${email.toLowerCase()}`)

export const startStaffSession = (email: string) => setCookie(STAFF_COOKIE, email.toLowerCase(), 'staff', STAFF_MAX_AGE)

export async function endStaffSession() {
  ;(await cookies()).delete(STAFF_COOKIE)
}

/** The logged-in agency staff member's email, or null. Removing them from ADMIN_EMAILS signs them out. */
export async function currentStaff(): Promise<string | null> {
  const token = (await cookies()).get(STAFF_COOKIE)?.value
  if (!token) return null
  try {
    const {payload} = await jwtVerify(token, sessionSecret(), {algorithms: ['HS256'], audience: 'staff'})
    const email = payload.sub ?? ''
    if (!adminEmails().includes(email)) return null
    const record = await staffRecord(email)
    if (!record || startedBefore(payload.iat, record.passwordChangedAt)) return null
    return email
  } catch {
    return null
  }
}
