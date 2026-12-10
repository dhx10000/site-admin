import {withCustomer} from '@/lib/api'
import {uploadImage} from '@/lib/draft'

/** One image per request (the browser shrinks photos first; Vercel accepts request bodies up to 4.5 MB). */
export async function POST(request: Request) {
  return withCustomer(async (c) => {
    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) throw new Error('bad-image-type')
    return uploadImage(c, file.name, file.type, Buffer.from(await file.arrayBuffer()))
  })
}
