import 'server-only'
import {currentCustomer} from './auth'
import type {Customer} from './config'

/** Errors the editor explains to the owner; anything else is a server error. */
const KNOWN_ERRORS = ['merge-conflict', 'bad-version', 'bad-image-type', 'image-too-large']

/** Runs a handler for the logged-in customer; answers 401 otherwise and turns errors into JSON. */
export async function withCustomer(handler: (c: Customer) => Promise<unknown>) {
  const customer = await currentCustomer()
  if (!customer) return Response.json({error: 'not-logged-in'}, {status: 401})
  try {
    return Response.json(await handler(customer))
  } catch (error) {
    const message = (error as Error).message
    const known = KNOWN_ERRORS.includes(message)
    if (!known) console.error(error)
    return Response.json(
      {error: known ? message : 'server-error', detail: message},
      {status: known && message !== 'merge-conflict' ? 400 : 500},
    )
  }
}
