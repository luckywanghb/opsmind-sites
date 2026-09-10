'use client';

import * as React from 'react';

import { cn } from '@/lib/utils';

/* oxlint-disable jsx-a11y/label-has-associated-control -- Label supports either an htmlFor association or wrapping a control, which cannot be determined in this generic wrapper. */
function Label({ className, ...props }: React.ComponentProps<'label'>) {
  return (
    <label
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Label };
