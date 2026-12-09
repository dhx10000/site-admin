import {withCustomer} from '@/lib/api'
import {undo} from '@/lib/draft'

export const POST = () => withCustomer(undo)
