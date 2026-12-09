import 'server-only'
import {scryptSync, timingSafeEqual} from 'node:crypto'
import {cookies} from 'next/headers'
import {SignJWT, jwtVerify} from 'jose'

import {type Customer, customerById, sessionSecret} from './config'

const COOKIE = 'admin_session'
const MAX_AGE = 60 * 60 * 24 * 30 // 30 days

/** Hash format: scrypt$<salt hex>$<hash hex>, made by `npm run hash-password`. */
export function verifyPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'hex')
  const actual = scryptSync(password, Buffer.from(salt, 'hex'), expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export async function startSession(customer: Customer) {
  const token = await new SignJWT({})
    .setProtectedHeader({alg: 'HS256'})
    .setSubject(customer.id)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(sessionSecret())
  ;(await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  })
}

export async function endSession() {
  ;(await cookies()).delete(COOKIE)
}

/** The logged-in customer, or null. */
export async function currentCustomer(): Promise<Customer | null> {
  const token = (await cookies()).get(COOKIE)?.value
  if (!token) return null
  try {
    const {payload} = await jwtVerify(token, sessionSecret(), {algorithms: ['HS256']})
    return (payload.sub && customerById(payload.sub)) || null
  } catch {
    return null
  }
}
