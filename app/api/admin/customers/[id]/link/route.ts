import {AdminError, createLink, isStoredCustomer} from '@/lib/admin'
import {withStaff} from '@/lib/api'

/** A new "set your password" link; the previous one stops working. Also how a forgotten password is reset. */
export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  return withStaff(async () => {
    const {id} = await params
    if (!(await isStoredCustomer(id))) throw new AdminError('not-found')
    return {link: await createLink('customer', id, new URL(request.url).origin)}
  })
}
