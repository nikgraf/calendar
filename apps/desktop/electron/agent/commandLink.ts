import { failureText } from '@calendar/core';
import type { CommandLink } from '@calendar/agent/view';
import { execFile } from 'node:child_process';
import { lstat, mkdir, readlink, realpath, symlink, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The `solunivo` command on PATH (`solunivo-beta` for Beta: each variant
 * links its own name, `variantNames`): Settings › Agents links
 * `/usr/local/bin/solunivo` to the bundled relay wrapper
 * (`Contents/Resources/solunivo-cli`, which resolves symlinks), and removes
 * the link again. `/usr/local/bin` is on macOS's default PATH
 * (`/etc/paths`) for every shell, so no shell profile is touched; it is
 * usually root's, so macOS asks for an administrator's password, and the
 * privileged step creates the folder if it is missing and otherwise only
 * ever replaces or removes a symlink.
 */

/** Overrides the folder (the e2e harness points it under its temp profile). */
export const COMMAND_DIR_ENV = 'CALENDAR_COMMAND_DIR';
export const DEFAULT_COMMAND_DIR = '/usr/local/bin';

export interface CommandPlace {
  /** The folder on PATH the link goes into. */
  readonly dir: string;
  /** The command's name: the link's file name. */
  readonly name: string;
  /** The wrapper the link points to: this app's own. */
  readonly wrapper: string;
}

/** What the person did with macOS's password dialog. */
export type AdminOutcome = 'cancelled' | 'done';

/**
 * Runs `script` with /bin/sh as root, its `args` as "$1", "$2", …, after
 * macOS asked for an administrator's password with `prompt`.
 */
export type AdminRunner = (
  prompt: string,
  script: string,
  args: ReadonlyArray<string>,
) => Promise<AdminOutcome>;

/** Where the bundled wrapper of some copy of the app would be. */
const WRAPPER_SUFFIX = '.app/Contents/Resources/solunivo-cli';

const linkPath = (place: CommandPlace): string => join(place.dir, place.name);

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

const isPermissionError = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === 'EACCES' || code === 'EPERM' || code === 'EROFS';
};

const isMissing = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/** Gatekeeper runs a quarantined app from a random read-only mount that is gone once it quits. */
const isTranslocated = (wrapper: string): boolean => wrapper.includes('/AppTranslocation/');

const sameFile = async (a: string, b: string): Promise<boolean> => {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return false;
  }
};

/**
 * Whether a link to `target` is another copy of the app's. What the target
 * leads to counts too, as long as it exists: a copy that was deleted
 * leaves a dangling link behind, and that one may be replaced. Rejects
 * when the target can't be followed for another reason (a folder this user
 * may not read): what it leads to is unknown.
 */
const isOtherCopy = async (path: string, target: string): Promise<boolean> => {
  if (!target.endsWith(WRAPPER_SUFFIX)) {
    return false;
  }
  try {
    const real = await realpath(path);
    return real.endsWith(WRAPPER_SUFFIX) && (await lstat(real)).isFile();
  } catch (error) {
    if (isMissing(error)) {
      return true;
    }
    throw error;
  }
};

/** Where the command stands. Never throws: a read that fails is `unreadable`. */
export const readCommandLink = async (place: CommandPlace): Promise<CommandLink> => {
  const path = linkPath(place);
  let isLink: boolean;
  try {
    isLink = (await lstat(path)).isSymbolicLink();
  } catch (error) {
    if (isMissing(error)) {
      return isTranslocated(place.wrapper)
        ? { kind: 'translocated', path }
        : { kind: 'absent', path };
    }
    return {
      kind: 'unreadable',
      path,
      reason: error instanceof Error ? error.message : failureText(error),
    };
  }
  if (!isLink) {
    return { kind: 'taken', path };
  }
  let target: string;
  try {
    target = await readlink(path);
    if (target === place.wrapper || (await sameFile(path, place.wrapper))) {
      return { kind: 'installed', path };
    }
    if (!(await isOtherCopy(path, target))) {
      return { kind: 'taken', path };
    }
  } catch (error) {
    return {
      kind: 'unreadable',
      path,
      reason: error instanceof Error ? error.message : failureText(error),
    };
  }
  return isTranslocated(place.wrapper)
    ? { kind: 'translocated', path }
    : { kind: 'otherCopy', path, target };
};

/*
 * The privileged scripts. Paths arrive as arguments, never in the text.
 * Install creates the folder when it is missing (`/usr/local/bin`, and
 * `/usr/local` with it, root's like the rest of /usr). Apart from that,
 * each one touches nothing but Solunivo's own symlink at "$link":
 * - OWN_FOLDER: the folder must belong to whoever runs the script (root)
 *   and not be writable by everyone. Otherwise another user could have put
 *   the link there, or swap it between the check and the change.
 * - ONLY_OURS judges the link again as root as `readCommandLink` judged
 *   it: anything else put there after the pane read it (a file, another
 *   program's link) stops it.
 */
const ARGS = 'dir="$1"; wrapper="$2"; link="$3"';
const OWN_FOLDER = [
  'if [ ! -O "$dir" ] || [ -n "$(/usr/bin/find -H "$dir" -prune -perm -0002)" ]; then',
  '  echo "Other users can change $dir, so Solunivo leaves it alone." >&2; exit 4',
  'fi',
];
const ONLY_OURS = [
  'not_ours() { echo "$link is not Solunivo’s" >&2; exit 3; }',
  `is_wrapper() { case "$1" in *${WRAPPER_SUFFIX}) ;; *) return 1 ;; esac; }`,
  'if [ -L "$link" ]; then',
  '  if [ ! "$link" -ef "$wrapper" ]; then',
  '    is_wrapper "$(/usr/bin/readlink "$link")" || not_ours',
  '    if [ -e "$link" ]; then',
  '      [ -f "$link" ] && is_wrapper "$(/bin/realpath "$link")" || not_ours',
  '    fi',
  '  fi',
  'elif [ -e "$link" ]; then not_ours; fi',
];
const INSTALL_SCRIPT = [
  ARGS,
  '/bin/mkdir -p "$dir" || exit 1',
  ...OWN_FOLDER,
  ...ONLY_OURS,
  '/bin/ln -sfn "$wrapper" "$link"',
].join('\n');
const REMOVE_SCRIPT = [ARGS, ...OWN_FOLDER, ...ONLY_OURS, '/bin/rm -f "$link"'].join('\n');

const refusal = (current: CommandLink): Error => {
  switch (current.kind) {
    case 'taken':
      return new Error(`${current.path} is another program; Solunivo leaves it alone.`);
    case 'translocated':
      return new Error('Move Solunivo to the Applications folder and open it again first.');
    case 'unreadable':
      return new Error(`${current.path} could not be read: ${current.reason}`);
    case 'absent':
    case 'installed':
    case 'notOffered':
    case 'otherCopy':
      return new Error('The command is not offered here.');
  }
};

/** Links the command to this app's wrapper, replacing another copy's link. */
export const installCommandLink = async (
  place: CommandPlace,
  admin: AdminRunner,
): Promise<AdminOutcome> => {
  const current = await readCommandLink(place);
  if (current.kind === 'installed') {
    return 'done';
  }
  if (current.kind !== 'absent' && current.kind !== 'otherCopy') {
    throw refusal(current);
  }
  const path = linkPath(place);
  try {
    await mkdir(place.dir, { recursive: true });
    if (current.kind === 'otherCopy') {
      await unlink(path);
    }
    await symlink(place.wrapper, path);
    return 'done';
  } catch (error) {
    if (!isPermissionError(error)) {
      throw error;
    }
  }
  return admin(`Solunivo wants to add the ${place.name} command to ${place.dir}.`, INSTALL_SCRIPT, [
    place.dir,
    place.wrapper,
    path,
  ]);
};

/** Removes the command when it is Solunivo's (this copy's or another's); anything else stays. */
export const removeCommandLink = async (
  place: CommandPlace,
  admin: AdminRunner,
): Promise<AdminOutcome> => {
  const current = await readCommandLink(place);
  if (current.kind === 'absent') {
    return 'done';
  }
  if (current.kind !== 'installed' && current.kind !== 'otherCopy') {
    throw refusal(current);
  }
  const path = linkPath(place);
  try {
    await unlink(path);
    return 'done';
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return 'done';
    }
    if (!isPermissionError(error)) {
      throw error;
    }
  }
  return admin(
    `Solunivo wants to remove the ${place.name} command from ${place.dir}.`,
    REMOVE_SCRIPT,
    [place.dir, place.wrapper, path],
  );
};

/**
 * AppleScript's `do shell script … with administrator privileges`: macOS's
 * own password dialog, then the script as root. Every value goes in as an
 * argument and reaches the shell through `quoted form of`.
 */
export const ADMIN_APPLESCRIPT: ReadonlyArray<string> = [
  'on run argv',
  'set shellCommand to "/bin/sh -c " & quoted form of (item 2 of argv) & " solunivo"',
  'repeat with i from 3 to count of argv',
  'set shellCommand to shellCommand & " " & quoted form of (item i of argv)',
  'end repeat',
  'do shell script shellCommand with prompt (item 1 of argv) with administrator privileges',
  'end run',
];

/** AppleScript's "User canceled." */
const USER_CANCELED = '(-128)';

export const osascriptAdmin: AdminRunner = (prompt, script, args) =>
  new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/osascript',
      [...ADMIN_APPLESCRIPT.flatMap((line) => ['-e', line]), prompt, script, ...args],
      (error, _stdout, stderr) => {
        if (!error) {
          resolve('done');
        } else if (stderr.includes(USER_CANCELED)) {
          resolve('cancelled');
        } else {
          reject(
            new Error(stderr.trim().replace(/^\d+:\d+: execution error: /u, '') || error.message),
          );
        }
      },
    );
  });
