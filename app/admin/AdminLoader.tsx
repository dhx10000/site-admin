'use client'

import dynamic from 'next/dynamic'

/** Browser only, so the page can read the saved language while starting. */
const Admin = dynamic(() => import('./Admin'), {ssr: false})

export default function AdminLoader(props: {noDatabase: boolean; staffEmail: string}) {
  return <Admin {...props} />
}
