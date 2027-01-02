import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './field'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input data-slot="input" className={cn(fieldStyles, 'h-11 sm:h-9', className)} {...props} />
  )
}
