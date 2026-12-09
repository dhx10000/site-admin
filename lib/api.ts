import 'server-only'
import {currentCustomer} from './auth'
import type {Customer} from './config'

/** Runs a handler for the logged-in customer; answers 401 otherwise and turns errors into JSON. */
export async function withCustomer(handler: (c: Customer) => Promise<unknown>) {
  const customer = await currentCustomer()
  if (!customer) return Response.json({error: 'not-logged-in'}, {status: 401})
  try {
    return Response.json(await handler(customer))
  } catch (error) {
    console.error(error)
    const message = (error as Error).message
    return Response.json(
      {error: message === 'merge-conflict' ? 'merge-conflict' : 'server-error', detail: message},
      {status: 500},
    )
  }
}
