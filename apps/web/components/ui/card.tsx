import { clsx } from 'clsx';
import type { ReactNode } from 'react';

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('rounded-card bg-surface p-6 shadow-card', className)}>{children}</div>
  );
}
