import {createLink, listCustomers, saveCustomer, staffList} from '@/lib/admin'
import {withStaff} from '@/lib/api'

export async function GET() {
  return withStaff(async () => ({customers: await listCustomers(), staff: await staffList()}))
}

/** Adds a customer and returns their one-time "set your password" link. */
export async function POST(request: Request) {
  return withStaff(async () => {
    const customer = await saveCustomer(await request.json())
    return {customer, link: await createLink('customer', customer.id, new URL(request.url).origin)}
  })
}
