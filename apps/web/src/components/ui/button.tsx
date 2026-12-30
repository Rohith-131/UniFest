import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 min-h-11 px-4 text-sm cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-surface hover:bg-primary-hover',
        secondary: 'bg-primary-soft text-primary hover:bg-border',
        outline: 'border border-border bg-surface text-ink hover:bg-bg',
        ghost: 'text-ink hover:bg-primary-soft hover:text-primary',
        danger: 'bg-danger text-surface hover:opacity-90',
      },
      size: {
        md: 'min-h-11 px-4 text-sm',
        lg: 'min-h-12 px-6 text-base',
        sm: 'min-h-11 px-3 text-sm',
        icon: 'min-h-11 min-w-11 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';
