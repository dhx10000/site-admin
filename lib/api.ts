import 'server-only'
import {AdminError} from './admin'
import {currentCustomer, currentStaff} from './auth'
import type {Customer} from './config'

/** Errors the editor explains to the owner; anything else is a server error. */
const KNOWN_ERRORS = [
  'merge-conflict',
  'bad-version',
  'bad-image-type',
  'image-too-large',
  'build-failed',
  'build-not-ready',
  'github-statuses',
]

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

/** Runs a handler for logged-in agency staff (/admin); answers 401 otherwise. */
export async function withStaff(handler: (email: string) => Promise<unknown>) {
  const email = await currentStaff()
  if (!email) return Response.json({error: 'not-logged-in'}, {status: 401})
  try {
    return Response.json((await handler(email)) ?? {ok: true})
  } catch (error) {
    if (error instanceof AdminError) return Response.json({error: error.message}, {status: 400})
    const message = (error as Error).message
    if (message === 'no-database') return Response.json({error: 'no-database'}, {status: 500})
    console.error(error)
    return Response.json({error: 'server-error', detail: message}, {status: 500})
  }
}
