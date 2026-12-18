/**
 * @file
 *
 * Reads the commits each first-parent merge of a range carries.
 *
 * A changelog is generated from the first-parent history, one entry per landed change, so a merge is read by its own
 * message alone. A `feat` or `fix` commit landed inside a merge whose subject has another type (a `ci:` or `test:`
 * merge) is therefore invisible to it; the merge's carried commits are what lets the changelog list it.
 */

/**
 * Runs `git` with the given arguments and resolves with its standard output.
 */
export type RunGit = (gitArguments: readonly string[]) => Promise<string>;

/**
 * A prefix on every line of the parents listing, so a root commit, which has no parents, still has a line of its own
 * after a trailing newline is stripped.
 */
const PARENTS_LINE_PREFIX = 'P';

/**
 * Reads, for each first-parent commit of a range in `git log --first-parent` order, the messages of the non-merge
 * commits it brought in through its other parents: the commits a merge carries, empty for a commit that is not a merge.
 *
 * The result lines up with `git log <range> --format=%B --first-parent -z`, one element per commit.
 *
 * @param range - The revision range (`<tag>..HEAD`, or a single revision for its whole history).
 * @param runGit - Runs `git`.
 * @returns The carried messages of each commit, in `git log` order.
 */
export async function readCarriedCommitMessages(range: string, runGit: RunGit): Promise<string[][]> {
  const parentsOutput = await runGit(['log', `--format=${PARENTS_LINE_PREFIX}%P`, '--first-parent', range]);
  const parentLines = parentsOutput.split(/\r?\n/).filter((line) => line.startsWith(PARENTS_LINE_PREFIX));

  const carriedMessages: string[][] = [];
  for (const line of parentLines) {
    const [firstParent, ...otherParents] = line.slice(PARENTS_LINE_PREFIX.length).split(' ').filter(Boolean);
    if (firstParent === undefined || otherParents.length === 0) {
      carriedMessages.push([]);
      continue;
    }

    const output = await runGit(['log', '--format=%B', '--no-merges', '-z', ...otherParents, '--not', firstParent]);
    carriedMessages.push(output.split('\0').filter((message) => message.trim() !== ''));
  }

  return carriedMessages;
}
