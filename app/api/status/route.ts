import {withCustomer} from '@/lib/api'
import {draftStatus} from '@/lib/draft'

export const GET = () => withCustomer(draftStatus)
