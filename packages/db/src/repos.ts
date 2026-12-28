import { Layer } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { AccountRepo } from './accountRepo.ts';
import { BirthdayRepo } from './birthdayRepo.ts';
import { CalendarRepo } from './calendarRepo.ts';
import { ContactRepo } from './contactRepo.ts';
import { DeviceSettingsRepo } from './deviceSettingsRepo.ts';
import { EventRepo } from './eventRepo.ts';
import { GoogleRequestCountRepo } from './googleRequestCountRepo.ts';
import { LocationGeoRepo } from './locationGeoRepo.ts';
import { PendingOpRepo } from './pendingOpRepo.ts';
import { RejectedChangeRepo } from './rejectedChangeRepo.ts';
import { SyncStateRepo } from './syncStateRepo.ts';
import { TaskRepo } from './taskRepo.ts';

/** One file per table; this module only assembles the layer. */
export * from './accountRepo.ts';
export * from './calendarRepo.ts';
export * from './eventRepo.ts';
export * from './pendingOpRepo.ts';
export * from './rejectedChangeRepo.ts';
export * from './syncStateRepo.ts';
export * from './taskRepo.ts';
export * from './contactRepo.ts';
export * from './birthdayRepo.ts';
export * from './deviceSettingsRepo.ts';
export * from './locationGeoRepo.ts';
export * from './googleRequestCountRepo.ts';

export const reposLayer: Layer.Layer<
  | AccountRepo
  | BirthdayRepo
  | CalendarRepo
  | ContactRepo
  | DeviceSettingsRepo
  | EventRepo
  | GoogleRequestCountRepo
  | LocationGeoRepo
  | PendingOpRepo
  | RejectedChangeRepo
  | SyncStateRepo
  | TaskRepo,
  never,
  Reactivity | SqlClient
> = Layer.mergeAll(
  AccountRepo.layer,
  BirthdayRepo.layer,
  CalendarRepo.layer,
  ContactRepo.layer,
  DeviceSettingsRepo.layer,
  EventRepo.layer,
  GoogleRequestCountRepo.layer,
  LocationGeoRepo.layer,
  PendingOpRepo.layer,
  RejectedChangeRepo.layer,
  SyncStateRepo.layer,
  TaskRepo.layer,
);
