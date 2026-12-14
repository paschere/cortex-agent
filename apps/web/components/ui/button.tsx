import { clsx } from 'clsx';
import * as React from 'react';

/**
 * Pill-shaped, bold, and big enough to hit with a thumb.
 *
 * The primary button is solid ink (black in light, white in dark); everything
 * else recedes to a soft outline or to nothing at all. It gives a little under
 * the finger when pressed, so the click is felt.
 */
export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'default' | 'outline' | 'ghost' | 'danger';
  }
>(({ className, variant = 'default', ...props }, ref) => (
  <button
    ref={ref}
    className={clsx(
      'inline-flex min-h-10 items-center justify-center gap-2 rounded-pill px-5 py-2 text-sm font-semibold',
      'transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100',
      variant === 'default' &&
        'cortex-primary-button bg-primary text-white hover:bg-primary-strong',
      variant === 'outline' &&
        'border border-border-strong bg-surface text-ink hover:border-ink-faint/40 hover:bg-surface-2',
      variant === 'ghost' && 'text-ink-muted hover:bg-surface-2 hover:text-ink',
      // Reserved for what cannot be undone. It never appears on anything a
      // person can dismiss, which is what keeps the colour meaningful.
      variant === 'danger' && 'bg-rose text-white hover:brightness-95',
      className,
    )}
    {...props}
  />
));
Button.displayName = 'Button';
