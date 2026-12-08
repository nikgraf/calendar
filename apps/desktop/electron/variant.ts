import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppVariant, packagedVariant, variantNames } from './variantNames.ts';

const readOwnPackage = (): unknown => {
  try {
    return JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The variant this process is: dev for a run from source, else the one
 * the packaged `package.json` names (the forge config writes it from
 * `SOLUNIVO_VARIANT`). Read once, at startup.
 */
export const APP_VARIANT: AppVariant = app.isPackaged ? packagedVariant(readOwnPackage()) : 'dev';

export const APP_NAMES = variantNames(APP_VARIANT);
