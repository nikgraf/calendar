import packaged from './variants.json' with { type: 'json' };

/**
 * The desktop app's three variants, which run side by side on one Mac:
 * production (`Solunivo.app`), Beta (`Solunivo Beta.app`, built from every
 * push to main) and dev (a run from source). Everything two of them would
 * both claim differs: the profile folder (Electron names it after the
 * product name), the watched settings file, the agent socket, the
 * command Settings › Agents links onto PATH (also the MCP entry's name)
 * and, for the two that are packaged, the bundle id and the update feed.
 * Apple data is the Mac's and is shared by all three.
 *
 * Pure: the CLI relay imports it too. `variant.ts` says which one runs.
 */
export type AppVariant = 'beta' | 'dev' | 'production';

/** The packaged variants: what `SOLUNIVO_VARIANT` may name at build time. */
export type PackagedVariant = Exclude<AppVariant, 'dev'>;

export interface VariantNames {
  /** The agent gateway's socket, in `~/.solunivo/run`. */
  readonly agentSocket: string;
  /** The command linked onto PATH, and the name of the app's MCP entry. */
  readonly command: string;
  /** The app's name: the App menu, and the profile folder in Application Support. */
  readonly productName: string;
  /** The watched settings file, in `~/.solunivo`. */
  readonly settingsFile: string;
  /** Where the app asks for a newer version of itself; none for a run from source. */
  readonly updateFeed: string | undefined;
}

const RELEASES = 'https://github.com/nikgraf/calendar/releases';

const NAMES: Readonly<Record<AppVariant, VariantNames>> = {
  beta: {
    agentSocket: 'agent-beta.sock',
    command: 'solunivo-beta',
    productName: packaged.beta.productName,
    settingsFile: 'solunivo-beta.jsonc',
    updateFeed: `${RELEASES}/download/beta/RELEASES.json`,
  },
  dev: {
    agentSocket: 'agent-dev.sock',
    command: 'solunivo-dev',
    // A run from source is named after the package: Electron reads its name.
    productName: '@calendar/desktop',
    settingsFile: 'solunivo-dev.jsonc',
    updateFeed: undefined,
  },
  production: {
    agentSocket: 'agent.sock',
    command: 'solunivo',
    productName: packaged.production.productName,
    settingsFile: 'solunivo.jsonc',
    updateFeed: `${RELEASES}/latest/download/RELEASES.json`,
  },
};

export const variantNames = (variant: AppVariant): VariantNames => NAMES[variant];

/** The `package.json` field the forge config writes into a packaged app. */
export const VARIANT_FIELD = 'solunivoVariant';

/**
 * Which packaged variant an app's `package.json` names. Anything but Beta
 * is production, so a build from before the field existed stays itself.
 */
export const packagedVariant = (packageJson: unknown): PackagedVariant =>
  typeof packageJson === 'object' &&
  packageJson !== null &&
  VARIANT_FIELD in packageJson &&
  packageJson[VARIANT_FIELD] === 'beta'
    ? 'beta'
    : 'production';
