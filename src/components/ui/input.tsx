import type * as React from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './field'

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(fieldStyles, 'h-11 sm:h-9', className)}
      {...props}
    />
  )
}

export { Input }
