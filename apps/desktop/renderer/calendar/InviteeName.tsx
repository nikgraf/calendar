import { nameAndAddress } from '@calendar/core';

/**
 * A guest in a list row: the name, with its address under it in the
 * secondary ink, or the address alone when there is no other name.
 */
export function InviteeName({
  person,
}: {
  person: { readonly displayName?: string | undefined; readonly email: string };
}) {
  const { address, name } = nameAndAddress(person);
  return (
    <span className="flex min-w-0 flex-col select-text" title={address}>
      <span className="truncate">{name ?? address}</span>
      {name ? <span className="truncate text-xs text-ink-secondary">{address}</span> : null}
    </span>
  );
}
