'use client'

import dynamic from 'next/dynamic'

// The editor keeps the chat and language in the browser, so it is only rendered there.
const Editor = dynamic(() => import('./Editor'), {ssr: false})

export default Editor
