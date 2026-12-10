import {redirect} from 'next/navigation'

import {currentCustomer} from '@/lib/auth'
import Editor from './EditorLoader'

export default async function Home() {
  const customer = await currentCustomer()
  if (!customer) redirect('/login')
  // SUPPORT_CONTACT: who owners should contact, e.g. "Anna Nowak, anna@studio.pl, +48 600 000 000".
  return (
    <Editor
      siteName={customer.name}
      liveUrl={customer.liveUrl ?? null}
      contact={process.env.SUPPORT_CONTACT?.trim() || null}
    />
  )
}
