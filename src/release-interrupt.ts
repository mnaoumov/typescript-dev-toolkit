/**
 * @file
 *
 * Ctrl+C during a release. While the release has edited files it has not committed yet, an interrupt puts those
 * files back the way they were, so the tree is clean and the release can simply be run again. After the tag, an
 * interrupt says what is on origin and how to resume. A dry run prints the same edits as a diff and restores them the
 * same way. A file that was already changed when the release started editing (an uncommitted `npm install` that
 * touched `package.json`) is put back to its content then, not to `HEAD`, so the owner's edit survives and the
 * release's does not. Re-implemented after `obsidian-plugin-dev-kit`'s `src/release/interrupt.ts` (MIT).
 */

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { errorToString } from '@mnaoumov/typescript-lib/error';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  dirname,
  join
} from 'node:path';
import process from 'node:process';

import { exec } from './exec.ts';
import {
  execFromRoot,
  resolvePathFromRootSafe
} from './root.ts';

/**
 * The exit code of a process ended by Ctrl+C (128 + SIGINT).
 */
export const INTERRUPTED_EXIT_CODE = 130;

/**
 * Parameters for {@link guardReleaseInterrupt}.
 */
export interface GuardReleaseInterruptParams {
  /**
   * How the guard reaches the process. Defaults to the real `SIGINT` and `process.exit`.
   */
  readonly hooks?: InterruptHooks;

  /**
   * Runs once on the first Ctrl+C, before the process exits. A failure is reported, never swallowed, and the
   * process still exits.
   *
   * @param write - Writes a line for the person running the release.
   * @returns A {@link Promise} that resolves when the cleanup is done.
   */
  readonly onInterrupt: (write: (text: string) => void) => Promise<void>;
}

/**
 * What the guard needs from the process. Injected so a test can see the exit code without ending the test run.
 */
export interface InterruptHooks {
  /**
   * Ends the process.
   *
   * @param code - The exit code.
   */
  readonly exit: (code: number) => void;

  /**
   * Registers a Ctrl+C listener.
   *
   * @param listener - The listener.
   * @returns What removes the listener again.
   */
  readonly onInterrupt: (listener: () => void) => () => void;

  /**
   * Writes a line for the person running the release.
   *
   * @param text - The text.
   */
  readonly write: (text: string) => void;
}

/**
 * An active guard.
 */
export interface ReleaseInterruptGuard {
  /**
   * Unregisters the listener. Calling it again does nothing.
   */
  readonly stop: () => void;
}

/**
 * The uncommitted changes of the working tree at one moment, as paths relative to the project root.
 */
export interface WorkingTreeChanges {
  /**
   * Tracked paths that differ from `HEAD`, staged or not, including a staged new file.
   */
  readonly changedPaths: readonly string[];

  /**
   * The content of every path in {@link WorkingTreeChanges.changedPaths} and
   * {@link WorkingTreeChanges.untrackedPaths} at that moment, `null` where no file exists (a tracked file deleted in
   * the working tree). {@link restoreWorkingTreeChanges} writes back an already changed path from it, and without it
   * leaves such a path alone.
   */
  readonly contents?: ReadonlyMap<string, Buffer | null>;

  /**
   * Untracked paths that are not ignored.
   */
  readonly untrackedPaths: readonly string[];
}

/**
 * A path that was already changed when the release started editing, and whose content differs now.
 */
interface EditedPath {
  /**
   * The content now, `null` when no file exists.
   */
  readonly after: Buffer | null;

  /**
   * The content when the release started editing, `null` when no file existed.
   */
  readonly before: Buffer | null;

  /**
   * The path, relative to the project root.
   */
  readonly path: string;
}

/**
 * What changed since a {@link WorkingTreeChanges} snapshot.
 */
interface WorkingTreeChangesSince {
  /**
   * Tracked paths unchanged then and changed now.
   */
  readonly changedPaths: readonly string[];

  /**
   * Paths already changed then whose content differs now, sorted.
   */
  readonly editedPaths: readonly EditedPath[];

  /**
   * Untracked paths that did not exist then.
   */
  readonly untrackedPaths: readonly string[];
}

/**
 * The real process: `SIGINT`, `process.exit` and standard error.
 *
 * @returns The hooks.
 */
export function getProcessInterruptHooks(): InterruptHooks {
  return {
    exit(code: number): void {
      process.exit(code);
    },
    onInterrupt(listener: () => void): () => void {
      process.on('SIGINT', listener);
      return (): void => {
        process.off('SIGINT', listener);
      };
    },
    write(text: string): void {
      process.stderr.write(`${text}\n`);
    }
  };
}

/**
 * While the guard is active, the first Ctrl+C runs {@link GuardReleaseInterruptParams.onInterrupt} and exits with
 * {@link INTERRUPTED_EXIT_CODE}. Registering a `SIGINT` listener removes Node's default exit, so the guard ends the
 * process itself. A second Ctrl+C while the cleanup runs is ignored, so the cleanup is never cut in half.
 *
 * @param params - The {@link GuardReleaseInterruptParams}.
 * @returns The guard.
 */
export function guardReleaseInterrupt(params: GuardReleaseInterruptParams): ReleaseInterruptGuard {
  const hooks = params.hooks ?? getProcessInterruptHooks();
  let isHandling = false;
  let isActive = true;
  const unregister = hooks.onInterrupt(() => {
    if (isHandling) {
      return;
    }
    isHandling = true;
    invokeAsyncSafely(handle);
  });

  return {
    stop(): void {
      if (!isActive) {
        return;
      }

      isActive = false;
      unregister();
    }
  };

  async function handle(): Promise<void> {
    try {
      await params.onInterrupt((text) => {
        hooks.write(text);
      });
    } catch (error) {
      hooks.write(`Cleaning up after Ctrl+C failed: ${errorToString(error)}`);
    }
    hooks.exit(INTERRUPTED_EXIT_CODE);
  }
}

/**
 * Reads the uncommitted changes of the working tree.
 *
 * @returns A {@link Promise} that resolves to the {@link WorkingTreeChanges}.
 */
export async function readWorkingTreeChanges(): Promise<WorkingTreeChanges> {
  const changedPaths = splitNullSeparated(await execFromRoot(['git', 'diff', '--name-only', '-z', 'HEAD'], { isQuiet: true }));
  const untrackedPaths = splitNullSeparated(await execFromRoot(['git', 'ls-files', '--others', '--exclude-standard', '-z'], { isQuiet: true }));
  const contents = new Map<string, Buffer | null>();
  for (const path of [...changedPaths, ...untrackedPaths]) {
    contents.set(path, await readFileOrNull(path));
  }
  return { changedPaths, contents, untrackedPaths };
}

/**
 * Renders every change made since `before` as plain diff text, without writing anything to git: a tracked path is
 * diffed against `HEAD` (`--no-optional-locks`, because even `git diff` may refresh the index), and a new untracked
 * file is shown whole, each line prefixed with `+`. A path that was already changed before and has been edited since is
 * diffed against its content then (`git diff --no-index` over two temporary copies), under a line saying so.
 * Re-implemented after `obsidian-plugin-dev-kit`'s dry-run diff in
 * `src/release/release.ts` (MIT).
 *
 * @param before - The changes when the release started editing.
 * @returns A {@link Promise} that resolves to the diff text, empty when nothing changed since.
 */
export async function renderWorkingTreeDiff(before: WorkingTreeChanges): Promise<string> {
  const { changedPaths, editedPaths, untrackedPaths: newPaths } = await readWorkingTreeChangesSince(before);
  const parts: string[] = [];

  if (changedPaths.length > 0) {
    parts.push(await execFromRoot(['git', '--no-optional-locks', 'diff', '--no-color', 'HEAD', '--', ...changedPaths], { isQuiet: true }));
  }

  for (const path of [...newPaths].sort()) {
    const content = await readFile(resolvePathFromRootSafe({ path }), 'utf-8');
    const lines = content.replace(/\r?\n$/, '').split(/\r?\n/).map((line) => `+${line}`);
    parts.push([`new file ${path}`, ...lines].join('\n'));
  }

  for (const { after, before: contentBefore, path } of editedPaths) {
    parts.push(`already changed before the release, diffed against its content then: ${path}`, await diffContents(path, contentBefore, after));
  }

  return parts.join('\n');
}

/**
 * Undoes every change made since `before`: a tracked path that was unchanged then is restored from `HEAD` (in the
 * index and the working tree, which also removes a staged new file), and an untracked path that did not exist then
 * is deleted. A path that was already changed before is written back to its content in
 * {@link WorkingTreeChanges.contents} (deleted again when no file existed), in the working tree only, so the owner's
 * uncommitted edit survives and the release's goes. One left unchanged since is not touched, and so is any such path
 * when `before` carries no contents.
 *
 * @param before - The changes when the release started editing.
 * @returns A {@link Promise} that resolves to the paths it put back, sorted.
 */
export async function restoreWorkingTreeChanges(before: WorkingTreeChanges): Promise<string[]> {
  const { changedPaths, editedPaths, untrackedPaths: newPaths } = await readWorkingTreeChangesSince(before);

  if (changedPaths.length > 0) {
    await execFromRoot(['git', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...changedPaths], { isQuiet: true });
  }

  for (const path of newPaths) {
    await rm(resolvePathFromRootSafe({ path }), { force: true });
  }

  for (const { before: contentBefore, path } of editedPaths) {
    const fullPath = resolvePathFromRootSafe({ path });
    if (contentBefore === null) {
      await rm(fullPath, { force: true });
    } else {
      await writeFile(fullPath, contentBefore);
    }
  }

  return [...changedPaths, ...newPaths, ...editedPaths.map(({ path }) => path)].sort();
}

async function diffContents(path: string, before: Buffer | null, after: Buffer | null): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'release-dry-run-'));
  try {
    for (const [side, content] of [['a', before], ['b', after]] as const) {
      const copyPath = join(folder, side, path);
      await mkdir(dirname(copyPath), { recursive: true });
      await writeFile(copyPath, content ?? '');
    }
    // `--no-index` exits 1 when the files differ, which is the expected case here.
    return await exec(['git', 'diff', '--no-index', '--no-color', '--no-prefix', '--', `a/${path}`, `b/${path}`], {
      cwd: folder,
      isQuiet: true,
      shouldFailIfCalledFromOutsideRoot: false,
      shouldIgnoreExitCode: true
    });
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}

function isSameContent(a: Buffer | null, b: Buffer | null): boolean {
  return a === null || b === null ? a === b : Buffer.from(a).equals(Buffer.from(b));
}

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(resolvePathFromRootSafe({ path }));
  } catch {
    return null;
  }
}

async function readWorkingTreeChangesSince(before: WorkingTreeChanges): Promise<WorkingTreeChangesSince> {
  const changedPaths = splitNullSeparated(await execFromRoot(['git', 'diff', '--name-only', '-z', 'HEAD'], { isQuiet: true }));
  const untrackedPaths = splitNullSeparated(await execFromRoot(['git', 'ls-files', '--others', '--exclude-standard', '-z'], { isQuiet: true }));
  const changedBefore = new Set(before.changedPaths);
  const untrackedBefore = new Set(before.untrackedPaths);
  const editedPaths: EditedPath[] = [];
  for (const [path, contentBefore] of before.contents ?? []) {
    const after = await readFileOrNull(path);
    if (!isSameContent(contentBefore, after)) {
      editedPaths.push({ after, before: contentBefore, path });
    }
  }
  editedPaths.sort((a, b) => a.path.localeCompare(b.path));
  return {
    changedPaths: changedPaths.filter((path) => !changedBefore.has(path)),
    editedPaths,
    untrackedPaths: untrackedPaths.filter((path) => !untrackedBefore.has(path))
  };
}

function splitNullSeparated(text: string): string[] {
  return text.split('\0').filter(Boolean);
}
