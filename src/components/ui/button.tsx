import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const base =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md border text-base/6 font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 sm:text-sm/6 [&_svg]:pointer-events-none [&_svg]:shrink-0'
const variants = {
  default: 'border-transparent bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
  outline: 'border-input bg-transparent text-foreground hover:bg-accent',
  ghost: 'border-transparent text-foreground hover:bg-accent',
}
const sizes = {
  default: 'h-11 px-[13px] sm:h-10 sm:px-[15px]',
  sm: 'h-8 px-3 text-sm',
  icon: 'size-10',
}

export function Button({
  className,
  variant = 'default',
  size = 'default',
  type = 'button',
  ...props
}: ComponentProps<'button'> & { variant?: keyof typeof variants; size?: keyof typeof sizes }) {
  return (
    <button
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(base, variants[variant], sizes[size], className)}
      {...props}
    />
  )
}
