/**
 * The message stands at the form's top; Save is in the footer, on screen
 * wherever the form is scrolled. Whoever pressed it from the repeat
 * fields saw nothing happen: the form scrolls back up to the message. By
 * hand, as `scrollIntoView` would move every scrolling ancestor.
 */
const reveal = (message: HTMLElement | null): void => {
  for (let each = message?.parentElement; each; each = each.parentElement) {
    if (each.scrollTop > 0) {
      each.scrollTop = 0;
      return;
    }
  }
};

/** Why Save refused the form or failed, over its fields. A new reason is brought into view. */
export function FormError({ message }: { message: string | null }) {
  return message ? (
    <p
      className="select-text rounded-control bg-fill p-2 text-sm text-danger"
      data-testid="form-error"
      key={message}
      ref={reveal}
    >
      {message}
    </p>
  ) : null;
}
