import {withCustomer} from '@/lib/api'
import {restore} from '@/lib/draft'

export async function POST(request: Request) {
  const {sha} = (await request.json().catch(() => ({}))) as {sha?: string}
  return withCustomer((c) => restore(c, String(sha ?? '')))
}
