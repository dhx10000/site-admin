import {endStaffSession} from '@/lib/auth'

export async function POST(request: Request) {
  await endStaffSession()
  return Response.redirect(new URL('/admin/login', request.url), 303)
}
