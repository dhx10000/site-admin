import {withCustomer} from '@/lib/api'
import {discard} from '@/lib/draft'

export const POST = () => withCustomer(discard)
