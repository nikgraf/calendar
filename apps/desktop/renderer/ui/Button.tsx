import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

export type ButtonVariant = 'danger' | 'destructive' | 'ghost' | 'primary' | 'raised' | 'secondary';

const VARIANT: Record<ButtonVariant, string> = {
  danger: 'text-danger hover:bg-fill',
  /** The answer that deletes, in a question that asks first. */
  destructive: 'bg-danger text-on-danger hover:bg-danger/90',
  ghost: 'text-ink-secondary hover:bg-fill hover:text-ink',
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  /** The secondary on a surface already drawn in `fill` (the lesson banner). */
  raised: 'bg-surface-raised text-ink hover:bg-hairline',
  secondary: 'bg-fill text-ink hover:bg-hairline',
};

const SIZE = {
  md: 'h-8 px-3 text-sm',
  sm: 'h-7 px-2.5 text-xs',
} as const;

/**
 * A text button in one of the roles the design uses: the one filled ink
 * action of a surface, a soft-filled secondary (`raised` on a surface
 * already drawn in `fill`), a quiet ghost, a red-text destructive one
 * and, where a question asks before deleting, its filled red answer.
 * Always `type="button"` unless told otherwise.
 */
export function Button({
  children,
  className = '',
  size = 'md',
  submit = false,
  variant = 'secondary',
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLButtonElement> | undefined;
  readonly size?: keyof typeof SIZE;
  /** A form's submit button; everything else is a plain button. */
  readonly submit?: boolean;
  readonly variant?: ButtonVariant;
}) {
  return (
    <button
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control font-medium whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      type={submit ? 'submit' : 'button'}
      {...rest}
    >
      {children}
    </button>
  );
}
