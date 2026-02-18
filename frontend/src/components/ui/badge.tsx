import * as React from 'react'
import { cn } from '@/lib/utils'

export function Badge({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-700',
        className,
      )}
      {...props}
    />
  )
}
