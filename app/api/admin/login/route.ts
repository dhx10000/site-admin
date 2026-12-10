import {checkPassword, staffRecord, startStaffSession} from '@/lib/auth'
import {adminEmails} from '@/lib/config'
import {attemptKeys, clearFailures, isLocked, recordFailure} from '@/lib/ratelimit'
import {hasStore} from '@/lib/store'

export async function POST(request: Request) {
  const form = await request.formData()
  const email = String(form.get('email') ?? '')
    .trim()
    .toLowerCase()
  const password = String(form.get('password') ?? '')
  const keys = attemptKeys(request, 'staff', email)
  const back = (error: string) => Response.redirect(new URL(`/admin/login?error=${error}`, request.url), 303)

  if (!hasStore()) return back('no-database')
  if (await isLocked(keys)) return back('locked')
  const record = adminEmails().includes(email) ? await staffRecord(email) : null
  if (!checkPassword(password, record?.passwordHash)) {
    await recordFailure(keys)
    await new Promise((resolve) => setTimeout(resolve, 500))
    return back('1')
  }
  await clearFailures(keys)
  await startStaffSession(email)
  return Response.redirect(new URL('/admin', request.url), 303)
}
