import {timingSafeEqual} from 'node:crypto'

import {setupStaff} from '@/lib/admin'
import {MIN_PASSWORD, startStaffSession} from '@/lib/auth'
import {adminEmails} from '@/lib/config'
import {attemptKeys, isLocked, recordFailure} from '@/lib/ratelimit'
import {hasStore} from '@/lib/store'

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** First password for someone in ADMIN_EMAILS, proven with ADMIN_SETUP_CODE. */
export async function POST(request: Request) {
  const form = await request.formData()
  const email = String(form.get('email') ?? '')
    .trim()
    .toLowerCase()
  const code = String(form.get('code') ?? '')
  const password = String(form.get('password') ?? '')
  const keys = attemptKeys(request, 'setup', email)
  const back = (error: string) => Response.redirect(new URL(`/admin/setup?error=${error}`, request.url), 303)

  const setupCode = process.env.ADMIN_SETUP_CODE ?? ''
  if (!hasStore()) return back('no-database')
  if (setupCode.length < 12) return back('no-setup-code')
  if (await isLocked(keys)) return back('locked')
  if (!adminEmails().includes(email) || !same(code, setupCode)) {
    await recordFailure(keys)
    return back('wrong-code')
  }
  if (password.length < MIN_PASSWORD) return back('short')
  if (password !== String(form.get('password2') ?? '')) return back('mismatch')
  if (!(await setupStaff(email, password))) return back('already-set')
  await startStaffSession(email)
  return Response.redirect(new URL('/admin', request.url), 303)
}
