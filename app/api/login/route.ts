import {checkPassword, startSession} from '@/lib/auth'
import {customerByEmail} from '@/lib/config'
import {attemptKeys, clearFailures, isLocked, recordFailure} from '@/lib/ratelimit'

export async function POST(request: Request) {
  const form = await request.formData()
  const email = String(form.get('email') ?? '')
    .trim()
    .toLowerCase()
  const password = String(form.get('password') ?? '')
  const keys = attemptKeys(request, 'email', email)
  const back = (error: string) => Response.redirect(new URL(`/login?error=${error}`, request.url), 303)

  if (await isLocked(keys)) return back('locked')
  const customer = await customerByEmail(email)
  if (!customer || !checkPassword(password, customer.passwordHash)) {
    await recordFailure(keys)
    await new Promise((resolve) => setTimeout(resolve, 500))
    return back('1')
  }
  await clearFailures(keys)
  await startSession(customer)
  return Response.redirect(new URL('/', request.url), 303)
}
