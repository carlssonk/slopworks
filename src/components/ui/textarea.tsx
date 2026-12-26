import type * as React from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './field'

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea data-slot="textarea" className={cn(fieldStyles, 'block', className)} {...props} />
  )
}

export { Textarea }
