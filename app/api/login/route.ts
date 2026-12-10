import {startSession, verifyPassword} from '@/lib/auth'
import {customerByEmail} from '@/lib/config'
import {clearFailures, isLocked, recordFailure} from '@/lib/ratelimit'

export async function POST(request: Request) {
  const form = await request.formData()
  const email = String(form.get('email') ?? '')
    .trim()
    .toLowerCase()
  const password = String(form.get('password') ?? '')
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const keys = [`email:${email}`, `ip:${ip}`]

  if (isLocked(keys)) return Response.redirect(new URL('/login?error=locked', request.url), 303)

  const customer = customerByEmail(email)
  // Same work for unknown emails, so they can't be told apart by timing.
  const ok = verifyPassword(password, customer?.passwordHash ?? 'scrypt$00$00') && customer
  if (!ok) {
    recordFailure(keys)
    await new Promise((resolve) => setTimeout(resolve, 500))
    return Response.redirect(new URL('/login?error=1', request.url), 303)
  }
  clearFailures(keys)
  await startSession(customer)
  return Response.redirect(new URL('/', request.url), 303)
}
