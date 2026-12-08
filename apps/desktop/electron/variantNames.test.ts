import { describe, expect, it } from 'vite-plus/test';
import packaged from './variants.json' with { type: 'json' };
import {
  type AppVariant,
  packagedVariant,
  VARIANT_FIELD,
  type VariantNames,
  variantNames,
} from './variantNames.ts';

const VARIANTS: ReadonlyArray<AppVariant> = ['beta', 'dev', 'production'];

describe('variantNames', () => {
  it.each<keyof VariantNames>(['agentSocket', 'command', 'productName', 'settingsFile'])(
    'gives each variant its own %s, so all three can run at once',
    (key) => {
      const values = VARIANTS.map((variant) => variantNames(variant)[key]);
      expect(new Set(values).size).toBe(VARIANTS.length);
    },
  );

  it('gives the two packaged variants their own bundle id and update feed', () => {
    expect(packaged.beta.bundleId).not.toBe(packaged.production.bundleId);
    expect(variantNames('beta').updateFeed).not.toBe(variantNames('production').updateFeed);
    expect(variantNames('dev').updateFeed).toBeUndefined();
  });

  it('names the packaged apps as the forge config does', () => {
    expect(variantNames('production').productName).toBe('Solunivo');
    expect(variantNames('beta').productName).toBe('Solunivo Beta');
  });
});

describe('packagedVariant', () => {
  it('reads Beta from the field the forge config writes', () => {
    expect(packagedVariant({ [VARIANT_FIELD]: 'beta' })).toBe('beta');
  });

  it('takes anything else for production', () => {
    expect(packagedVariant({ [VARIANT_FIELD]: 'production' })).toBe('production');
    expect(packagedVariant({ name: '@calendar/desktop' })).toBe('production');
    expect(packagedVariant(null)).toBe('production');
  });
});
