import {withCustomer} from '@/lib/api'
import {history} from '@/lib/draft'

export const GET = () => withCustomer(history)
