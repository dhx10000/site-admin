import {AdminError, createLink} from '@/lib/admin'
import {withStaff} from '@/lib/api'
import {adminEmails} from '@/lib/config'

/** A "set your password" link for someone in ADMIN_EMAILS (new colleague, or a forgotten password). */
export async function POST(request: Request) {
  return withStaff(async () => {
    const {email} = (await request.json()) as {email?: string}
    const e = String(email ?? '').toLowerCase()
    if (!adminEmails().includes(e)) throw new AdminError('not-found')
    return {link: await createLink('staff', e, new URL(request.url).origin)}
  })
}
