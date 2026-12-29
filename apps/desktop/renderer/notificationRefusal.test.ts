import { expect, it, vi } from 'vite-plus/test';

type Subscribe = (listener: () => void) => () => void;

const store = vi.hoisted(() => ({ subscribe: (() => () => {}) as Subscribe }));
vi.mock('react', () => ({
  useSyncExternalStore: (subscribe: Subscribe, read: () => boolean) => {
    store.subscribe = subscribe;
    return read();
  },
}));

const { hearPermission, useNotificationsRefused: refused } =
  await import('./notificationRefusal.ts');

const REFUSAL = { asked: true, granted: false };

it('tells every section on screen what macOS answered', () => {
  refused();
  const [events, tasks] = [vi.fn(), vi.fn()];
  const leave = [store.subscribe(events), store.subscribe(tasks)];
  hearPermission(REFUSAL);
  expect(refused()).toBe(true);
  expect(events).toHaveBeenCalledOnce();
  expect(tasks).toHaveBeenCalledOnce();
  hearPermission({ asked: true, granted: true });
  expect(refused()).toBe(false);
  expect(tasks).toHaveBeenCalledTimes(2);
  for (const go of leave) {
    go();
  }
});

it('forgets the refusal once the last section is gone, not before', () => {
  refused();
  const [events, tasks] = [store.subscribe(() => {}), store.subscribe(() => {})];
  hearPermission(REFUSAL);
  events();
  expect(refused()).toBe(true);
  tasks();
  expect(refused()).toBe(false);
});

it('keeps no refusal that arrives after the sections closed', () => {
  hearPermission(REFUSAL);
  expect(refused()).toBe(false);
});
