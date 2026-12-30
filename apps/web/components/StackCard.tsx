import type { ComponentProps } from 'react';
import { Card } from '@/components/ui';

/** A card whose parts stand below each other with even space. */
export function StackCard({ children, ...rest }: ComponentProps<typeof Card>) {
  return <Card {...rest}><div className="flex min-w-0 flex-col gap-4">{children}</div></Card>;
}
