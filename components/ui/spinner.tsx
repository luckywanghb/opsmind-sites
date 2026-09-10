import { cn } from '@/lib/utils';
import { Loader2Icon } from 'lucide-react';

/* oxlint-disable jsx-a11y/prefer-tag-over-role -- Loader2Icon is the status indicator itself; replacing the SVG with output would change its icon rendering. */
function Spinner({ className, ...props }: React.ComponentProps<'svg'>) {
  return (
    <Loader2Icon
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      className={cn('size-4 animate-spin', className)}
      {...props}
    />
  );
}

export { Spinner };
