import {startSession, verifyPassword} from '@/lib/auth'
import {customerByEmail} from '@/lib/config'

export async function POST(request: Request) {
  const form = await request.formData()
  const email = String(form.get('email') ?? '')
  const password = String(form.get('password') ?? '')
  const customer = customerByEmail(email)
  // Same response time for unknown emails, so they can't be probed.
  const ok = verifyPassword(password, customer?.passwordHash ?? 'scrypt$00$00') && customer
  if (!ok) return Response.redirect(new URL('/login?error=1', request.url), 303)
  await startSession(customer)
  return Response.redirect(new URL('/', request.url), 303)
}
