import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

interface ButtonProps {
  readonly children: string;
  readonly disabled?: boolean;
  readonly onClick: (click: { readonly detail: number }) => void;
}

const buttons = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./useAgentsState.ts', () => ({
  useAgentsState: () => ({
    pending: [{ agentName: 'Hermes', id: 'r1', summary: { lines: ['Work'], title: 'Lunch' } }],
  }),
}));
vi.mock('../Dialog.tsx', () => ({
  Dialog: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock('../ui/Button.tsx', () => ({
  Button: (props: ButtonProps) => {
    buttons.set(props.children, props);
    return null;
  },
}));

const { AgentApprovalDialog } = await import('./AgentApprovalDialog.tsx');
const button = (label: string) => buttons.get(label) as ButtonProps;

beforeEach(() => {
  buttons.clear();
  renderToStaticMarkup(<AgentApprovalDialog />);
});

// With one of them on, it would take the focus from what is being typed.
it('opens with every button off, Later too', () => {
  expect([...buttons.keys()]).toEqual(['Later', 'Decline', 'Approve']);
  expect([...buttons.keys()].map((label) => button(label).disabled)).toEqual([true, true, true]);
});

it('takes no second click of a double click as an answer: the first one brought it up', () => {
  const agentsDecide = vi.fn(() => Promise.resolve(null));
  vi.stubGlobal('window', { calendarBridge: { agentsDecide } });
  for (const label of ['Decline', 'Approve']) {
    button(label).onClick({ detail: 2 });
  }
  expect(agentsDecide).not.toHaveBeenCalled();
  button('Approve').onClick({ detail: 1 });
  expect(agentsDecide).toHaveBeenCalledExactlyOnceWith('r1', 'approve');
  vi.unstubAllGlobals();
});
