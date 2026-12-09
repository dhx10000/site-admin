import {redirect} from 'next/navigation'

import {currentCustomer} from '@/lib/auth'
import Editor from './EditorLoader'

export default async function Home() {
  const customer = await currentCustomer()
  if (!customer) redirect('/login')
  return <Editor siteName={customer.name} liveUrl={customer.liveUrl ?? null} />
}
