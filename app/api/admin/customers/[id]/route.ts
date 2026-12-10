import {AdminError, isStoredCustomer, removeCustomer, saveCustomer} from '@/lib/admin'
import {withStaff} from '@/lib/api'

type Context = {params: Promise<{id: string}>}

export async function PATCH(request: Request, {params}: Context) {
  return withStaff(async () => ({customer: await saveCustomer(await request.json(), (await params).id)}))
}

export async function DELETE(_request: Request, {params}: Context) {
  return withStaff(async () => {
    const {id} = await params
    if (!(await isStoredCustomer(id))) throw new AdminError('not-found')
    await removeCustomer(id)
  })
}
