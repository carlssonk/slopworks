import type * as React from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './field'
import { ChevronDownIcon } from 'lucide-react'

function NativeSelect({
  className,
  size = 'default',
  ...props
}: Omit<React.ComponentProps<'select'>, 'size'> & { size?: 'sm' | 'default' }) {
  return (
    <span className="relative block w-full min-w-0" data-slot="native-select-wrapper">
      <select
        data-slot="native-select"
        data-size={size}
        className={cn(
          fieldStyles,
          'h-11 appearance-none pr-[39px] sm:h-9 sm:pr-[35px] data-[size=sm]:h-[34px] data-[size=sm]:py-1 data-[size=sm]:text-sm/6 data-[size=sm]:font-medium',
          className,
        )}
        {...props}
      />
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground select-none"
        aria-hidden="true"
        data-slot="native-select-icon"
      />
    </span>
  )
}

export { NativeSelect }
