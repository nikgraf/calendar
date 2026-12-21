import { useAction } from '@calendar/app-state';
import { Button } from './Button.tsx';

/** A read that failed (`useLoaded`), where its value would be: why, and another try. */
export function LoadFailed({
  error,
  onRetry,
  testId,
}: {
  error: string;
  onRetry: () => Promise<void>;
  testId: string;
}) {
  const { busy, run } = useAction();
  return (
    <div className="mt-2" data-testid={testId}>
      <p className="text-sm text-danger" role="alert">
        {error}
      </p>
      <Button className="mt-3" disabled={busy} onClick={() => void run(onRetry)}>
        Try again
      </Button>
    </div>
  );
}
