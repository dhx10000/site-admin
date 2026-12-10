import {readLink, redeemLink} from '@/lib/admin'
import {MIN_PASSWORD, startSession, startStaffSession} from '@/lib/auth'
import {customerById} from '@/lib/config'

/** The form on /welcome/<token>: sets the password, uses up the link and signs the person in. */
export async function POST(request: Request) {
  const form = await request.formData()
  const token = String(form.get('token') ?? '')
  const password = String(form.get('password') ?? '')
  const go = (path: string) => Response.redirect(new URL(path, request.url), 303)
  const back = (error: string) => go(`/welcome/${encodeURIComponent(token)}?error=${error}`)

  if (!/^[\w-]{20,100}$/.test(token) || !(await readLink(token))) return back('expired')
  if (password.length < MIN_PASSWORD) return back('short')
  if (password !== String(form.get('password2') ?? '')) return back('mismatch')
  const invite = await redeemLink(token, password)
  if (!invite) return back('expired')
  if (invite.kind === 'staff') {
    await startStaffSession(invite.id)
    return go('/admin')
  }
  const customer = await customerById(invite.id)
  if (!customer) return back('expired')
  await startSession(customer)
  return go('/')
}
