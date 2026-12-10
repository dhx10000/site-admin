import {redirect} from 'next/navigation'
import {connection} from 'next/server'

import {currentStaff} from '@/lib/auth'
import {hasStore} from '@/lib/store'
import AdminLoader from './AdminLoader'

export default async function AdminPage() {
  // Decided per request: whether the database is connected and who is signed in.
  await connection()
  if (!hasStore()) return <AdminLoader noDatabase staffEmail="" />
  const email = await currentStaff()
  if (!email) redirect('/admin/login')
  return <AdminLoader noDatabase={false} staffEmail={email} />
}
