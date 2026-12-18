import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { CONTROL_CLASS } from './buttonStyles.ts';

export type ButtonVariant = 'danger' | 'destructive' | 'primary' | 'secondary';

const VARIANT: Record<ButtonVariant, string> = {
  danger: `${CONTROL_CLASS} text-danger`,
  destructive: 'bg-danger text-on-danger not-disabled:hover:bg-danger/90',
  primary: 'bg-primary text-on-primary not-disabled:hover:bg-primary-hover',
  secondary: `${CONTROL_CLASS} text-ink`,
};

const SIZE = {
  md: 'h-8 rounded-control px-3 text-sm',
  sm: 'h-7 rounded-control px-2.5 text-xs',
  /** An action inside a row of a list (Make primary, Remove, Open in Maps). */
  xs: 'h-6 rounded-md px-2 text-xs',
} as const;

/**
 * A text button, always drawn as one: the filled ink action of a surface
 * (`primary`), every other action on the control face with the fine edge
 * (`secondary`), one that offers to remove something in red on that face
 * (`danger`), and the red fill that confirms a removal already asked
 * about (`destructive`). Always `type="button"` unless told otherwise.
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
  readonly ref?: Ref<HTMLButtonElement>;
  readonly size?: keyof typeof SIZE;
  /** A form's submit button; everything else is a plain button. */
  readonly submit?: boolean;
  readonly variant?: ButtonVariant;
}) {
  return (
    <button
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-[background-color,box-shadow] disabled:cursor-default disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      type={submit ? 'submit' : 'button'}
      {...rest}
    >
      {children}
    </button>
  );
}
