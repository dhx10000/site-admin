import {withCustomer} from '@/lib/api'
import {publish} from '@/lib/draft'

export const POST = () => withCustomer(publish)
