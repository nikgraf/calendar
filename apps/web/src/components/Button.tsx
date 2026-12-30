import type { ReactNode } from 'react';

const base =
  'inline-flex items-center justify-center rounded-control px-5 py-3 font-medium no-underline transition-colors duration-[120ms] @max-[375px]:px-3.5 @max-[375px]:text-[15px] @max-[325px]:px-2 @max-[325px]:text-sm';

const buttonClass = {
  // On the dark download band: a light button on the ink ground.
  inverted: `${base} bg-on-primary text-primary hover:bg-highlight`,
  primary: `${base} bg-primary text-on-primary hover:bg-primary-hover`,
  secondary:
    'min-h-11 py-3 text-[15px] font-medium underline decoration-hairline-strong underline-offset-4 hover:decoration-current @max-[375px]:text-sm @max-[325px]:text-[13px]',
} as const;

export function ButtonLink({
  children,
  href,
  variant = 'primary',
}: {
  children: ReactNode;
  href: string;
  variant?: keyof typeof buttonClass;
}) {
  return (
    <a className={buttonClass[variant]} href={href}>
      {children}
    </a>
  );
}
