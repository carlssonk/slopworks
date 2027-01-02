import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './field'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea data-slot="textarea" className={cn(fieldStyles, 'block', className)} {...props} />
  )
}
