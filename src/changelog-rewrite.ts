/**
 * @file
 *
 * Rewrites the already-published sections of a `CHANGELOG.md` into the `grouped` layout a release now writes, so a
 * project's history reads the same way as its next release.
 *
 * Only a section that is still the flat list of commit subjects a release used to write is rewritten. Its bullets are
 * matched back to the first-parent commits of the section's tag range, which brings back what the bullet alone lost:
 * the issue title an issue-closing `re #<n>` merge carries in its body, and the `BREAKING CHANGE:` footer. A bullet no
 * commit matches (the history was rewritten, or the bullet was edited by hand) is grouped from its own text. A section
 * that is anything other than a bullet list was written or edited by a person, so it is kept as it is. So is a bullet
 * list none of whose bullets matched a commit or is a Conventional Commits subject: it is hand-written prose, which the
 * grouped layout would only wrap in a count line and an `### Other changes` heading.
 */

import type { ChangelogCommitEntry } from './changelog-grouping.ts';

import {
  isChangelogBulletLine,
  isConventionalChangelogEntry,
  linkTrailingIssueReferences,
  renderGroupedChangelogSection,
  selectOutrankingEntries
} from './changelog-grouping.ts';
import {
  toChangelogCommitEntry,
  withCarriedBreakingChangeFooters
} from './version.ts';

/**
 * The outcome of {@link linkChangelogReferences}.
 */
export interface ChangelogReferenceLinkResult {
  /**
   * The new `CHANGELOG.md` content, with LF line endings.
   */
  readonly content: string;

  /**
   * The sections whose references were linked, newest first.
   */
  readonly linked: readonly LinkedChangelogSection[];
}

/**
 * The outcome of {@link rewriteChangelog}.
 */
export interface ChangelogRewriteResult {
  /**
   * The new `CHANGELOG.md` content, with LF line endings.
   */
  readonly content: string;

  /**
   * The sections kept as they were, with the reason, newest first.
   */
  readonly kept: readonly KeptChangelogSection[];

  /**
   * The sections rewritten, newest first.
   */
  readonly rewritten: readonly RewrittenChangelogSection[];
}

/**
 * What {@link rewriteChangelog} needs from the repository.
 */
export interface ChangelogRewriteSource {
  /**
   * Reads, for each commit {@link getCommitMessages} returns and in the same order, the messages of the non-merge
   * commits it carries as a merge (empty for a commit that is not one). When given, a `feat`, `fix` or breaking
   * commit carried by a merge of a lower-ranked type is listed after that merge's bullet, as a release generates it.
   *
   * @param fromTag - The tag the range starts after, or `null` for the whole history up to {@link toTag}.
   * @param toTag - The tag the range ends at.
   * @returns The carried messages of each commit.
   */
  readonly getCarriedCommitMessages?: (fromTag: null | string, toTag: string) => Promise<readonly (readonly string[])[]>;

  /**
   * Reads the full messages of the first-parent commits in a range, in `git log` order.
   *
   * @param fromTag - The tag the range starts after, or `null` for the whole history up to {@link toTag}.
   * @param toTag - The tag the range ends at.
   * @returns The full commit messages.
   */
  readonly getCommitMessages: (fromTag: null | string, toTag: string) => Promise<readonly string[]>;

  /**
   * The repository's GitHub URL (`https://github.com/<owner>/<repo>`), which a bare `#n` reference of a rewritten
   * section links to. Without it the references stay bare text.
   */
  readonly repositoryUrl?: null | string;

  /**
   * The repository's tags.
   */
  readonly tags: readonly string[];
}

/**
 * A section {@link rewriteChangelog} kept as it was.
 */
export interface KeptChangelogSection {
  /**
   * Why it was kept.
   */
  readonly reason: string;

  /**
   * The version its heading names.
   */
  readonly version: string;
}

/**
 * A section {@link linkChangelogReferences} changed.
 */
export interface LinkedChangelogSection {
  /**
   * How many of its lines had a reference linked.
   */
  readonly linkedLineCount: number;

  /**
   * The section body with its references linked, without its heading.
   */
  readonly newBody: string;

  /**
   * The section body as it was, without its heading.
   */
  readonly oldBody: string;

  /**
   * The tag the version was released under, when the repository has one.
   */
  readonly tag: null | string;

  /**
   * The version its heading names.
   */
  readonly version: string;
}

/**
 * A section of a `CHANGELOG.md` as it now stands, whatever its layout.
 */
export interface PublishedChangelogSection {
  /**
   * The section body, without its heading.
   */
  readonly body: string;

  /**
   * The tag the version was released under, when the repository has one.
   */
  readonly tag: null | string;

  /**
   * The version its heading names.
   */
  readonly version: string;
}

/**
 * A section {@link rewriteChangelog} rewrote.
 */
export interface RewrittenChangelogSection {
  /**
   * How many of its bullets were matched to a commit of its tag range.
   */
  readonly matchedCount: number;

  /**
   * The grouped section body, without its heading.
   */
  readonly newBody: string;

  /**
   * The section body as it was, without its heading.
   */
  readonly oldBody: string;

  /**
   * The tag the version was released under, when the repository has one.
   */
  readonly tag: null | string;

  /**
   * The version its heading names.
   */
  readonly version: string;
}

interface ChangelogSection {
  readonly bodyLines: readonly string[];
  readonly heading: string;
  readonly rawLines: readonly string[];
  readonly version: string;
}

interface FirstParentCommit {
  readonly carriedMessages: readonly string[];
  readonly message: string;
}

interface MatchedBullets {
  readonly entries: readonly ChangelogCommitEntry[];
  readonly matchedCount: number;
}

const BULLET_PREFIX = '- ';
const ISSUE_LINK_REG_EXP = /\[(?<label>[^\s[\]]*#\d+)\]\([^\s()]+\)/g;
const FULL_CHANGELOG_PREFIX = '**Full Changelog**:';
const NPM_LINK_PREFIX = '**npm**:';
const SECTION_HEADING_PREFIX = '## ';

/**
 * Writes the issue references at the end of every bullet of every section of a `CHANGELOG.md` as links (see
 * {@link linkTrailingIssueReferences}), whatever the section's layout, and changes nothing else. It converts the sections
 * a release wrote before it linked its references, including those already grouped, which {@link rewriteChangelog}
 * keeps as they are. A line that ends in anything but a list of references, and a reference already linked, stay.
 *
 * @param changelog - The current `CHANGELOG.md` content.
 * @param repositoryUrl - The repository's GitHub URL (`https://github.com/<owner>/<repo>`).
 * @param tags - The repository's tags.
 * @returns The new content and the sections it changed.
 */
export function linkChangelogReferences(changelog: string, repositoryUrl: string, tags: readonly string[]): ChangelogReferenceLinkResult {
  const lines = changelog.replaceAll('\r\n', '\n').split('\n');
  const firstHeadingIndex = lines.findIndex((line) => line.startsWith(SECTION_HEADING_PREFIX));
  const headerLines = firstHeadingIndex === -1 ? lines : lines.slice(0, firstHeadingIndex);
  const sections = firstHeadingIndex === -1 ? [] : splitSections(lines.slice(firstHeadingIndex));
  const tagSet = new Set(tags);
  const linked: LinkedChangelogSection[] = [];
  const outputLines = [...headerLines];

  for (const section of sections) {
    const newRawLines = section.rawLines.map((line) => isChangelogBulletLine(line) ? linkTrailingIssueReferences(line, repositoryUrl) : line);
    const linkedLineCount = newRawLines.filter((line, index) => line !== section.rawLines[index]).length;
    outputLines.push(...newRawLines);
    if (linkedLineCount > 0) {
      linked.push({
        linkedLineCount,
        newBody: newRawLines.slice(1).join('\n').trim(),
        oldBody: section.rawLines.slice(1).join('\n').trim(),
        tag: toTag(section.version, tagSet),
        version: section.version
      });
    }
  }

  return { content: outputLines.join('\n'), linked };
}

/**
 * Reads every non-empty section of a `CHANGELOG.md` as it now stands, which is what release notes are synced from.
 *
 * @param changelog - The current `CHANGELOG.md` content.
 * @param tags - The repository's tags.
 * @returns The sections, in file order.
 */
export function readPublishedChangelogSections(changelog: string, tags: readonly string[]): PublishedChangelogSection[] {
  const lines = changelog.replaceAll('\r\n', '\n').split('\n');
  const firstHeadingIndex = lines.findIndex((line) => line.startsWith(SECTION_HEADING_PREFIX));
  const sections = firstHeadingIndex === -1 ? [] : splitSections(lines.slice(firstHeadingIndex));
  const tagSet = new Set(tags);
  return sections
    .map((section) => ({ body: section.rawLines.slice(1).join('\n').trim(), tag: toTag(section.version, tagSet), version: section.version }))
    .filter((section) => section.body !== '');
}

/**
 * Rewrites every released section of a `CHANGELOG.md` that is still a flat list of commit subjects into the `grouped`
 * layout, keeping each heading as it is.
 *
 * @param changelog - The current `CHANGELOG.md` content.
 * @param source - The repository's tags and commits.
 * @returns The new content and what happened to each section.
 */
export async function rewriteChangelog(changelog: string, source: ChangelogRewriteSource): Promise<ChangelogRewriteResult> {
  const lines = changelog.replaceAll('\r\n', '\n').split('\n');
  const firstHeadingIndex = lines.findIndex((line) => line.startsWith(SECTION_HEADING_PREFIX));
  const headerLines = firstHeadingIndex === -1 ? lines : lines.slice(0, firstHeadingIndex);
  const sections = firstHeadingIndex === -1 ? [] : splitSections(lines.slice(firstHeadingIndex));
  const tags = new Set(source.tags);

  const kept: KeptChangelogSection[] = [];
  const rewritten: RewrittenChangelogSection[] = [];
  const outputBlocks = [trimTrailingBlankLines(headerLines).join('\n')];

  for (const [index, section] of sections.entries()) {
    const keptReason = getKeptReason(section);
    if (keptReason) {
      kept.push({ reason: keptReason, version: section.version });
      outputBlocks.push(trimTrailingBlankLines(section.rawLines).join('\n'));
      continue;
    }

    const tag = toTag(section.version, tags);
    const previousSection = sections[index + 1];
    const previousTag = previousSection ? toTag(previousSection.version, tags) : null;
    const isRangeKnown = tag !== null && (previousSection === undefined || previousTag !== null);
    const commits = isRangeKnown ? await readCommits(source, previousTag, tag) : [];
    const { entries, matchedCount } = matchBullets(section.bodyLines, commits);
    if (matchedCount === 0 && entries.every((entry) => !isConventionalChangelogEntry(entry.entry))) {
      kept.push({ reason: 'no bullet matched a commit or is a Conventional Commits subject, so a person wrote it', version: section.version });
      outputBlocks.push(trimTrailingBlankLines(section.rawLines).join('\n'));
      continue;
    }

    const oldBody = section.bodyLines.join('\n');
    const newBody = renderGroupedChangelogSection(entries, { repositoryUrl: source.repositoryUrl ?? null });
    rewritten.push({ matchedCount, newBody, oldBody, tag, version: section.version });
    outputBlocks.push(`${section.heading}\n\n${newBody}`);
  }

  return {
    content: `${outputBlocks.filter((block) => block !== '').join('\n\n')}\n`,
    kept,
    rewritten
  };
}

/**
 * Rewrites the release notes of a GitHub release whose changelog section {@link rewriteChangelog} rewrote.
 *
 * A release body a release wrote is its changelog section, a blank line, an optional `**npm**:` version link, and a
 * `**Full Changelog**` compare link. The body is rewritten only when its part above those links is still the section
 * as it was, so a release edited by hand after publishing is not overwritten unless asked. The links are kept as they
 * are.
 *
 * @param releaseBody - The release's current notes.
 * @param section - The section as it was and as it is to be. Passing the current body as both syncs the notes with it,
 *   which replaces only notes that differ from it by formatting alone.
 * @param shouldOverwriteEdited - Whether notes that are no longer the section as it was are rewritten anyway. That is
 *   right where the changelog was corrected after the release, for example to remove text that must not be public.
 * @returns The new notes, or `null` when the release was edited and has to be left alone.
 */
export function rewriteReleaseNotes(
  releaseBody: string,
  section: Pick<RewrittenChangelogSection, 'newBody' | 'oldBody'>,
  shouldOverwriteEdited = false
): null | string {
  const lines = releaseBody.replaceAll('\r\n', '\n').trim().split('\n');
  const linkIndex = findTrailerStartIndex(lines);
  const noteLines = linkIndex === -1 ? lines : trimTrailingEmptyLines(lines.slice(0, linkIndex));
  if (!shouldOverwriteEdited && toComparable(noteLines.join('\n')) !== toComparable(section.oldBody)) {
    return null;
  }

  return linkIndex === -1 ? section.newBody : `${section.newBody}\n\n${lines.slice(linkIndex).join('\n')}`;
}

// Array.prototype.findLastIndex is ES2023, above this package's lib.
function findLastIndex(lines: readonly string[], isMatch: (line: string) => boolean): number {
  return lines.map((line) => isMatch(line)).lastIndexOf(true);
}

function findMatchingEntryIndex(entries: readonly ChangelogCommitEntry[], bullet: string): number {
  // The line a commit renders to today, then its bare entry: a bullet an older toolkit wrote may lack the references.
  const comparable = toComparable(bullet);
  const renderedIndex = entries.findIndex((entry) => toComparable(toRenderedLine(entry)) === comparable);
  return renderedIndex === -1 ? entries.findIndex((entry) => toComparable(entry.entry) === comparable) : renderedIndex;
}

/**
 * Finds where the trailer of a release body starts: the `**Full Changelog**` line, or the `**npm**:` version-link
 * paragraphs right above it, which belong to the trailer and not to the notes.
 *
 * @param lines - The body's lines.
 * @returns The index of the trailer's first line, or `-1` when the body has no `**Full Changelog**` line.
 */
function findTrailerStartIndex(lines: readonly string[]): number {
  const linkIndex = findLastIndex(lines, (line) => line.startsWith(FULL_CHANGELOG_PREFIX));
  if (linkIndex === -1) {
    return -1;
  }
  const precedingLines = lines.slice(0, linkIndex);
  const lastNoteIndex = findLastIndex(precedingLines, (line) => line.trim() !== '' && !line.startsWith(NPM_LINK_PREFIX));
  const firstNpmLinkIndex = precedingLines.findIndex((line, index) => index > lastNoteIndex && line.startsWith(NPM_LINK_PREFIX));
  return firstNpmLinkIndex === -1 ? linkIndex : firstNpmLinkIndex;
}

function getKeptReason(section: ChangelogSection): null | string {
  if (section.bodyLines.length === 0) {
    return 'the section is empty';
  }

  if (section.bodyLines.some((line) => !line.startsWith(BULLET_PREFIX))) {
    return 'the section is not a plain bullet list, so a person wrote or edited it';
  }

  return null;
}

function matchBullets(bodyLines: readonly string[], commits: readonly FirstParentCommit[]): MatchedBullets {
  const unused = commits.map((commit) => toChangelogCommitEntry(withCarriedBreakingChangeFooters(commit.message, commit.carriedMessages)));
  const unusedCarried = commits.map((commit) => commit.carriedMessages);
  const bullets = bodyLines.map((line) => line.slice(BULLET_PREFIX.length).trim());
  const entries: ChangelogCommitEntry[] = [];
  let matchedCount = 0;

  for (const bullet of bullets) {
    const index = findMatchingEntryIndex(unused, bullet);
    if (index === -1) {
      entries.push({ detailLines: [], entry: bullet, hasBreakingFooter: false, references: [] });
      continue;
    }

    matchedCount++;
    const carriedEntries = unusedCarried.splice(index, 1).flat().map((message) => toChangelogCommitEntry(message));
    entries.push(
      ...unused.splice(index, 1).flatMap((entry) => [
        withPublishedText(entry, bullet),
        // A carried commit the section already lists as a bullet of its own stays where that bullet puts it.
        ...selectOutrankingEntries(entry, carriedEntries).filter((carried) => bullets.every((other) => findMatchingEntryIndex([carried], other) === -1))
      ])
    );
  }

  return { entries, matchedCount };
}

async function readCommits(source: ChangelogRewriteSource, previousTag: null | string, tag: string): Promise<readonly FirstParentCommit[]> {
  const messages = await source.getCommitMessages(previousTag, tag);
  const carriedMessages = await source.getCarriedCommitMessages?.(previousTag, tag) ?? [];
  return messages.map((message, index) => ({ carriedMessages: carriedMessages[index] ?? [], message }));
}

/**
 * Splits the lines from the first section heading on into sections.
 *
 * @param lines - The lines, the first of which is a section heading.
 * @returns The sections, in file order.
 */
function splitSections(lines: readonly string[]): ChangelogSection[] {
  const headingIndices = lines.map((line, index) => line.startsWith(SECTION_HEADING_PREFIX) ? index : -1).filter((index) => index !== -1);
  return headingIndices.map((headingIndex, position) => toSection(lines.slice(headingIndex, headingIndices[position + 1] ?? lines.length)));
}

/**
 * Reduces a line to what survives `lint:md:fix`: a published section was fixed after it was generated, which wraps
 * names in backticks and escapes brackets, and a GitHub release kept the text from before the fix. An issue reference
 * written as a link reads as its label, since {@link linkChangelogReferences} links references after publishing.
 *
 * @param text - The text.
 * @returns The text without issue links, backticks, backslashes and repeated whitespace.
 */
function toComparable(text: string): string {
  return text.replaceAll(ISSUE_LINK_REG_EXP, '$<label>').replaceAll(/[`\\]/g, '').replaceAll(/\s+/g, ' ').trim();
}

function toRenderedLine(entry: ChangelogCommitEntry): string {
  return entry.references.length === 0 ? entry.entry : `${entry.entry} (${entry.references.join(', ')})`;
}

function toSection(rawLines: readonly string[]): ChangelogSection {
  const heading = rawLines.slice(0, 1).join('');
  const bodyLines = rawLines.slice(1).filter((line) => line.trim() !== '');
  const version = heading.slice(SECTION_HEADING_PREFIX.length).trim().split(/\s+/, 1).join('');
  return { bodyLines, heading, rawLines, version };
}

function toTag(version: string, tags: ReadonlySet<string>): null | string {
  return [version, `v${version}`].find((candidate) => tags.has(candidate)) ?? null;
}

function trimTrailingBlankLines(lines: readonly string[]): readonly string[] {
  const lastIndex = findLastIndex(lines, (line) => line.trim() !== '');
  return lines.slice(0, lastIndex + 1);
}

function trimTrailingEmptyLines(lines: readonly string[]): string[] {
  const result = [...lines];
  while (result.length > 0 && result.at(-1)?.trim() === '') {
    result.pop();
  }
  return result;
}

/**
 * Puts a matched bullet's own text on its commit's entry. A bullet matches with formatting ignored, and `lint:md:fix`
 * may have added code spans and bracket escapes the commit subject never had, which the section needs to stay valid.
 *
 * @param entry - The commit's entry.
 * @param bullet - The matched bullet, without its marker.
 * @returns The entry with the bullet's text, or as it was when the bullet's references are formatted differently.
 */
function withPublishedText(entry: ChangelogCommitEntry, bullet: string): ChangelogCommitEntry {
  const referencesSuffix = ` (${entry.references.join(', ')})`;
  const text = bullet.endsWith(referencesSuffix) ? bullet.slice(0, -referencesSuffix.length) : bullet;
  return toComparable(text) === toComparable(entry.entry) ? { ...entry, entry: text } : entry;
}
