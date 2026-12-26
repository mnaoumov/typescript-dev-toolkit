/**
 * @file
 *
 * Groups the commit-derived entries of a new changelog section into plain-language sections, so the release notes a
 * release writes with nobody reviewing them can be scanned rather than read commit by commit.
 *
 * The input is still the first-parent commit history, so this is a deterministic transformation of what the author
 * already wrote: it sorts entries by their Conventional-Commits type, leaves out the commit types that do not change
 * what a user gets, merges entries that say the same thing or close the same issue, and swaps a `re #<n>` subject for
 * the issue title its body carries. Prose a human (or an agent) writes still goes in through `--changelog-file`.
 */

import type { BreakingChangeNote } from './breaking-change-footers.ts';
import type { PullRequestCredit } from './pull-request-credits.ts';

import { expandContinuedIssueReferences } from './continued-issue-references.ts';
import { renderPullRequestCredits } from './pull-request-credits.ts';

/**
 * How the generated changelog section of a release is laid out.
 *
 * - `grouped` — a one-line summary, then the entries under `### Breaking changes`, `### New`, `### Fixed`,
 *   `### Improved`, `### For developers`, `### Documentation` and `### Other changes`, with maintenance commits counted
 *   rather than listed.
 * - `commits` — one bullet per first-parent commit, in history order, as every release wrote before `grouped` existed.
 */
export type ChangelogStyle = 'commits' | 'grouped';

/**
 * Every {@link ChangelogStyle}, in the order the `--changelog-style` error lists them.
 */
export const CHANGELOG_STYLES: readonly ChangelogStyle[] = ['grouped', 'commits'];

/**
 * One first-parent commit, as {@link renderGroupedChangelogSection} takes it.
 */
export interface ChangelogCommitEntry {
  /**
   * The text of the commit's breaking-change footers, listed under the entry in `### Breaking changes`.
   */
  readonly breakingNotes?: readonly BreakingChangeNote[];

  /**
   * The pull requests of other people the commit landed. An entry with any is always listed, even one of a maintenance
   * type, because its author is thanked there.
   */
  readonly credits?: readonly PullRequestCredit[];

  /**
   * The body paragraphs left once the entry itself, the issue reference lines and the breaking-change footers are
   * removed, in order, each unwrapped onto one line. The first of them is the issue title an issue-closing `re #<n>`
   * merge carries, which an older merge may have hard-wrapped.
   */
  readonly detailLines: readonly string[];

  /**
   * The changelog line the commit produces before grouping: its subject, or the body line lifted onto a default merge
   * subject.
   */
  readonly entry: string;

  /**
   * Whether the commit carries a `BREAKING CHANGE:` footer. The `!` marker is read off {@link entry} itself.
   */
  readonly hasBreakingFooter: boolean;

  /**
   * The issue references the body names that {@link entry} does not already show, rendered as the line shows them.
   */
  readonly references: readonly string[];
}

/**
 * The commit types that change nothing a user of the release gets, so the grouped section counts them instead of
 * listing them. A commit of one of these types that is marked breaking is still listed, under breaking changes.
 */
export const MAINTENANCE_COMMIT_TYPES: ReadonlySet<string> = new Set(['build', 'chore', 'ci', 'refactor', 'style', 'test']);

interface ClassifiedEntry {
  readonly breakingNotes: readonly BreakingChangeNote[];
  readonly credits: readonly PullRequestCredit[];
  readonly issue: string | undefined;
  readonly references: readonly string[];
  readonly section: SectionDefinition;
  readonly text: string;
}

interface SectionDefinition {
  readonly heading: string;
  readonly plural: string;
  readonly singular: string;
}

interface SectionEntry {
  readonly breakingNotes: BreakingChangeNote[];
  readonly credits: PullRequestCredit[];
  readonly issue: string | undefined;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Merged entries collect references in place.
  references: string[];
  readonly text: string;
}

const BREAKING_SECTION: SectionDefinition = { heading: 'Breaking changes', plural: 'breaking changes', singular: 'breaking change' };
const NEW_SECTION: SectionDefinition = { heading: 'New', plural: 'new features', singular: 'new feature' };
const FIXED_SECTION: SectionDefinition = { heading: 'Fixed', plural: 'fixes', singular: 'fix' };
const IMPROVED_SECTION: SectionDefinition = { heading: 'Improved', plural: 'improvements', singular: 'improvement' };
const DEVELOPER_SECTION: SectionDefinition = { heading: 'For developers', plural: 'developer changes', singular: 'developer change' };
const DOCUMENTATION_SECTION: SectionDefinition = { heading: 'Documentation', plural: 'documentation changes', singular: 'documentation change' };
const OTHER_SECTION: SectionDefinition = { heading: 'Other changes', plural: 'other changes', singular: 'other change' };

/**
 * The sections, in the order they are rendered and summarized. An issue two sections would list stays in the earlier.
 */
const SECTIONS: readonly SectionDefinition[] = [
  BREAKING_SECTION,
  NEW_SECTION,
  FIXED_SECTION,
  IMPROVED_SECTION,
  DEVELOPER_SECTION,
  DOCUMENTATION_SECTION,
  OTHER_SECTION
];

/**
 * The commit scopes that mark a change to the API other developers call rather than to what a user of the release sees.
 */
const DEVELOPER_SCOPES: ReadonlySet<string> = new Set(['api', 'api-contract']);

const DEPENDENCIES_SCOPE = 'deps';

const SECTIONS_BY_TYPE = new Map<string, SectionDefinition>([
  ['docs', DOCUMENTATION_SECTION],
  ['feat', NEW_SECTION],
  ['fix', FIXED_SECTION],
  ['perf', IMPROVED_SECTION]
]);

const BREAKING_RANK = 3;
const FEATURE_RANK = 2;
const FIX_RANK = 1;

/**
 * The {@link getChangelogEntryRank} of a non-breaking entry by its type. Every type not listed ranks `0`.
 */
const RANKS_BY_TYPE = new Map<string, number>([
  ['feat', FEATURE_RANK],
  ['fix', FIX_RANK]
]);

const CONVENTIONAL_ENTRY_REG_EXP = /^(?<type>[a-z]+)(?:\((?<scope>[^()]*)\))?(?<breaking>!)?:\s+(?<description>\S.*)$/i;

/**
 * An issue-closing merge subject, whose readable half is the issue title on the body's first line.
 */
const ISSUE_ONLY_DESCRIPTION_REG_EXP = /^re (?<issue>#\d+)$/i;

/**
 * The prefix the bug and feature-request issue forms put on a title. The section heading already says which it is.
 */
const ISSUE_FORM_PREFIX_REG_EXP = /^\[(?:BUG|FR)\]\s*(?=\S)/i;

/**
 * The words of a `deps` commit that only clears a security advisory, which a user of the release does not notice. A
 * `deps` commit saying anything else (such as restoring startup) describes something a user does notice.
 */
const ADVISORY_ONLY_DESCRIPTION_REG_EXP = /\b(?:advisory|advisories|audit|vulnerable|vulnerability|vulnerabilities)\b|\bGHSA-|\bCVE-\d/i;

/**
 * An entry line ending in a parenthesized list of issue references and nothing else: bare `#n`, `owner/repo#n`, an
 * issue URL in angle brackets, or a reference already written as a link. A parenthesis holding anything else is prose.
 */
const TRAILING_REFERENCES_REG_EXP = /^(?<head>.*\S) \((?<references>(?:#\d+|[\w.-]+\/[\w.-]+#\d+|<https:\/\/github\.com\/[^\s<>]+>|\[[^\s[\]]*#\d+\]\(https:\/\/[^\s()]+\))(?:, (?:#\d+|[\w.-]+\/[\w.-]+#\d+|<https:\/\/github\.com\/[^\s<>]+>|\[[^\s[\]]*#\d+\]\(https:\/\/[^\s()]+\)))*)\)$/;

const BARE_ISSUE_REFERENCE_REG_EXP = /^#(?<number>\d+)$/;

const REPOSITORY_ISSUE_REFERENCE_REG_EXP = /^(?<slug>[\w.-]+\/[\w.-]+)#(?<number>\d+)$/;

/**
 * A changelog bullet: a `-`, `*` or `+` list marker and a space, after any indentation. Only such a line has its
 * trailing references linked.
 */
const BULLET_LINE_REG_EXP = /^\s*[-*+] /;

/**
 * Options of {@link renderGroupedChangelogSection}.
 */
export interface RenderGroupedChangelogSectionOptions {
  /**
   * The repository's GitHub URL (`https://github.com/<owner>/<repo>`). With it, a bare `#n` reference is written as a
   * link to that repository's issue (see {@link linkTrailingIssueReferences}); without it, it stays bare text.
   */
  readonly repositoryUrl?: null | string;
}

/**
 * A code span: a backtick run, the shortest text up to a backtick run of the same length.
 */
const CODE_SPAN_REG_EXP = /(?<!`)(?<fence>`+)(?!`)[\s\S]*?(?<!`)\k<fence>(?!`)/g;

/**
 * A square bracket and the backslashes right before it.
 */
const BRACKET_REG_EXP = /\\*[[\]]/g;

/**
 * Escapes the square brackets of an issue title outside its code spans, so a title such as `[BUG] Links break` is
 * published as text rather than read as a reference link with no definition (markdownlint's MD052).
 *
 * An issue title is written by whoever opened the issue, and no commit hook ever checks it, so it is the one part of a
 * generated entry that can carry Markdown the author never meant. A bracket already escaped is left as it is.
 *
 * @param text - The issue title.
 * @returns The title with every unescaped `[` and `]` outside a code span preceded by a backslash.
 */
export function escapeLinkBrackets(text: string): string {
  const parts: string[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(CODE_SPAN_REG_EXP)) {
    parts.push(escapeBracketsInPlainText(text.slice(lastIndex, match.index)), match[0]);
    lastIndex = match.index + match[0].length;
  }

  parts.push(escapeBracketsInPlainText(text.slice(lastIndex)));
  return parts.join('');
}

/**
 * Lists the references at the end of a changelog bullet that {@link linkTrailingIssueReferences} would rewrite: each bare
 * `#n` and `owner/repo#n` of the parenthesized reference lists ending the line. A line that is not a bullet, a reference
 * already linked and a reference anywhere else in the line are not listed.
 *
 * It reads the line with the same patterns as the rewrite, so the markdownlint rule built on it reports exactly the
 * lines `rewrite-changelog --link-references` changes.
 *
 * @param line - The changelog line.
 * @returns The unlinked references, in the order they appear.
 */
export function findUnlinkedTrailingIssueReferences(line: string): string[] {
  return isChangelogBulletLine(line) ? collectUnlinkedTrailingIssueReferences(line) : [];
}

/**
 * Ranks a changelog entry by what it means to a user of the release: a breaking change (a `!` marker or a
 * `BREAKING CHANGE:` footer) `3`, a `feat` `2`, a `fix` `1`, anything else `0`. {@link selectOutrankingEntries} compares
 * a merge with the commits it carries by this rank.
 *
 * @param entry - The entry.
 * @returns The rank.
 */
export function getChangelogEntryRank(entry: ChangelogCommitEntry): number {
  const groups = CONVENTIONAL_ENTRY_REG_EXP.exec(entry.entry)?.groups;
  return isBreakingChangelogEntry(entry) ? BREAKING_RANK : RANKS_BY_TYPE.get(String(groups?.['type']).toLowerCase()) ?? 0;
}

/**
 * Checks whether a changelog entry is a breaking change: a `!` marker or a `BREAKING CHANGE:` footer.
 *
 * @param entry - The entry.
 * @returns Whether the entry is a breaking change.
 */
export function isBreakingChangelogEntry(entry: ChangelogCommitEntry): boolean {
  return entry.hasBreakingFooter || CONVENTIONAL_ENTRY_REG_EXP.exec(entry.entry)?.groups?.['breaking'] !== undefined;
}

/**
 * Checks whether a changelog line is a bullet (`-`, `*` or `+` and a space, after any indentation), the only kind of
 * line whose trailing references are linked.
 *
 * @param line - The changelog line.
 * @returns Whether the line is a bullet.
 */
export function isChangelogBulletLine(line: string): boolean {
  return BULLET_LINE_REG_EXP.test(line);
}

/**
 * Checks whether a changelog entry is a Conventional Commits subject (`<type>[(<scope>)][!]: <description>`), which the
 * `grouped` layout files by its type. Any other entry goes to `### Other changes`.
 *
 * @param entry - The entry text, without its bullet.
 * @returns Whether the entry is a Conventional Commits subject.
 */
export function isConventionalChangelogEntry(entry: string): boolean {
  return CONVENTIONAL_ENTRY_REG_EXP.test(entry);
}

/**
 * Writes the issue references at the end of a changelog line as links, so they can be followed from the rendered
 * `CHANGELOG.md`: GitHub autolinks a bare `#10` in a conversation or a release body, never in a repository file.
 *
 * Only a parenthesized list made of references alone at the end of the line is touched (`- fix: x (#10, <https://...>)`,
 * or the `(#12)` a squash merge appends to its subject), and each such list right before it. In it a bare `#n` becomes `[#n](<repository>/issues/n)`, and an
 * `owner/repo#n` becomes `<https://github.com/owner/repo/issues/n>`, the form the changelog already uses for another
 * repository, because the spellchecker skips a URL but not a repository name. A bare `#n` that continues such a
 * reference's list (`owner/repo#1, #2`) is an issue of that repository too. A URL or a link stays as it is, so the
 * function can run over a line twice. `/issues/<n>` is right for a pull request or a discussion too: GitHub redirects
 * it to the thread.
 *
 * @param line - The changelog line, with or without its bullet.
 * @param repositoryUrl - The repository's GitHub URL (`https://github.com/<owner>/<repo>`). Without it a bare `#n` stays
 *   bare text.
 * @returns The line with its references linked.
 */
export function linkTrailingIssueReferences(line: string, repositoryUrl: null | string | undefined): string {
  const groups = TRAILING_REFERENCES_REG_EXP.exec(line)?.groups;
  if (!groups) {
    return line;
  }

  const baseUrl = repositoryUrl?.replace(/\/+$/, '');
  // The regular expression's `head` and `references` groups are not optional, so a match always fills them.
  const references = expandContinuedIssueReferences(String(groups['references'])).split(', ').map((reference) => {
    const bareNumber = BARE_ISSUE_REFERENCE_REG_EXP.exec(reference)?.groups?.['number'];
    if (bareNumber !== undefined) {
      return baseUrl ? `[#${bareNumber}](${baseUrl}/issues/${bareNumber})` : reference;
    }

    const repositoryGroups = REPOSITORY_ISSUE_REFERENCE_REG_EXP.exec(reference)?.groups;
    return repositoryGroups ? `<https://github.com/${String(repositoryGroups['slug'])}/issues/${String(repositoryGroups['number'])}>` : reference;
  });
  // A squash merge's `(#7)` and the references the body adds are two groups in a row; each is linked.
  return `${linkTrailingIssueReferences(String(groups['head']), repositoryUrl)} (${references.join(', ')})`;
}

/**
 * Renders the text of breaking-change footers as the lines that go under their entry: one nested bullet per footer, with
 * the footer's own list nested in it. A footer repeated word for word is rendered once.
 *
 * @param notes - The notes.
 * @param repositoryUrl - The repository's GitHub URL, as {@link linkTrailingIssueReferences} takes it.
 * @returns The lines.
 */
export function renderBreakingChangeNotes(notes: readonly BreakingChangeNote[], repositoryUrl: null | string | undefined): string[] {
  const blocks = notes.map(({ items, text }) => {
    const lines = text === '' ? items.map((item) => `  - ${item}`) : [`  - ${text}`, ...items.map((item) => `    - ${item}`)];
    return lines.map((line) => linkTrailingIssueReferences(line, repositoryUrl)).join('\n');
  });
  return [...new Set(blocks)];
}

/**
 * Renders the body of a new changelog section in the {@link ChangelogStyle} `grouped` layout.
 *
 * @param entries - The first-parent commits since the previous release, in `git log` order.
 * @param options - The {@link RenderGroupedChangelogSectionOptions}.
 * @returns The section body, without its `## <version>` heading and without a trailing newline.
 */
export function renderGroupedChangelogSection(entries: readonly ChangelogCommitEntry[], options: RenderGroupedChangelogSectionOptions = {}): string {
  const sectionEntries = new Map<SectionDefinition, SectionEntry[]>();
  let maintenanceCount = 0;

  for (const entry of entries) {
    const classified = classifyEntry(entry);
    if (!classified) {
      maintenanceCount++;
      continue;
    }

    const list = sectionEntries.get(classified.section) ?? [];
    sectionEntries.set(classified.section, list);
    const existing = list.find((sectionEntry) => sectionEntry.text === classified.text);
    if (!existing) {
      list.push({ breakingNotes: [...classified.breakingNotes], credits: [...classified.credits], issue: classified.issue, references: [...classified.references], text: classified.text });
      continue;
    }

    existing.breakingNotes.push(...classified.breakingNotes);
    existing.credits.push(...classified.credits);
    existing.references = [...new Set([...existing.references, ...classified.references])];
  }

  mergeRepeatedIssues(sectionEntries);

  const blocks = [toSummaryLine(sectionEntries, maintenanceCount)];
  for (const section of SECTIONS) {
    const list = sectionEntries.get(section);
    if (!list) {
      continue;
    }

    blocks.push(`### ${section.heading}`, list.map((sectionEntry) => toEntryBlock(sectionEntry, options.repositoryUrl)).join('\n'));
  }

  return blocks.join('\n\n');
}

/**
 * Picks the commits a first-parent merge carries that its own entry would hide from the changelog: a merge is read by
 * its subject alone, so a `feat` commit landed inside a `ci:` merge, or a `fix` inside a `test:` one, used to vanish
 * from the release notes. A carried commit is listed when its {@link getChangelogEntryRank} is above the merge's own;
 * one the merge's subject already ranks with (a `fix` inside a `feat` merge) is taken as described by it.
 *
 * @param mergeEntry - The merge commit's entry.
 * @param carriedEntries - The entries of the non-merge commits the merge brought in, in `git log` order.
 * @returns The carried entries to list after the merge's own, in the order given.
 */
export function selectOutrankingEntries(mergeEntry: ChangelogCommitEntry, carriedEntries: readonly ChangelogCommitEntry[]): ChangelogCommitEntry[] {
  const mergeRank = getChangelogEntryRank(mergeEntry);
  return carriedEntries.filter((entry) => getChangelogEntryRank(entry) > mergeRank);
}

function classifyEntry(entry: ChangelogCommitEntry): ClassifiedEntry | null {
  const breakingNotes = entry.breakingNotes ?? [];
  const credits = entry.credits ?? [];
  const groups = CONVENTIONAL_ENTRY_REG_EXP.exec(entry.entry)?.groups;
  if (!groups) {
    return { breakingNotes, credits, issue: undefined, references: entry.references, section: entry.hasBreakingFooter ? BREAKING_SECTION : OTHER_SECTION, text: entry.entry };
  }

  // The regular expression's `type` and `description` groups are not optional, so a match always fills them.
  const type = String(groups['type']).toLowerCase();
  const description = String(groups['description']);
  const scope = groups['scope'];
  const isBreaking = groups['breaking'] !== undefined || entry.hasBreakingFooter;
  const listedSection = isBreaking ? BREAKING_SECTION : toNonBreakingSection(type, (scope ?? '').toLowerCase(), description);
  const section = listedSection ?? (credits.length > 0 ? OTHER_SECTION : null);
  if (!section) {
    return null;
  }

  const issue = ISSUE_ONLY_DESCRIPTION_REG_EXP.exec(description)?.groups?.['issue'];
  const issueTitle = entry.detailLines[0];
  const isIssueTitleUsed = issue !== undefined && issueTitle !== undefined;
  const text = isIssueTitleUsed ? escapeLinkBrackets(issueTitle.replace(ISSUE_FORM_PREFIX_REG_EXP, '')) : description;
  const references = isIssueTitleUsed ? [issue, ...entry.references] : entry.references;
  return {
    breakingNotes,
    credits,
    issue: isIssueTitleUsed ? issue : undefined,
    references,
    section,
    text: scope ? `**${scope}:** ${text}` : text
  };
}

function collectUnlinkedTrailingIssueReferences(line: string): string[] {
  const groups = TRAILING_REFERENCES_REG_EXP.exec(line)?.groups;
  if (!groups) {
    return [];
  }

  // The regular expression's `head` and `references` groups are not optional, so a match always fills them.
  const references = String(groups['references']).split(', ').filter((reference) => BARE_ISSUE_REFERENCE_REG_EXP.test(reference) || REPOSITORY_ISSUE_REFERENCE_REG_EXP.test(reference));
  // A squash merge's `(#7)` and the references the body adds are two groups in a row; each is read.
  return [...collectUnlinkedTrailingIssueReferences(String(groups['head'])), ...references];
}

function countPhrase(count: number, section: SectionDefinition): string {
  return `${String(count)} ${count === 1 ? section.singular : section.plural}`;
}

function escapeBracketsInPlainText(text: string): string {
  return text.replaceAll(BRACKET_REG_EXP, (match: string) => {
    const backslashes = match.slice(0, -1);
    // An odd run of backslashes escapes the bracket; an even one is escaped backslashes only.
    const isEscaped = backslashes.replaceAll('\\\\', '') === '\\';
    return isEscaped ? match : `${backslashes}\\${match.slice(-1)}`;
  });
}

function joinPhrases(phrases: readonly string[]): string {
  const last = phrases.slice(-1).join('');
  return phrases.length === 1 ? last : `${phrases.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * Lists an issue once: several commits can close one issue under different types or scopes, and each would otherwise
 * repeat its title. The entry in the earliest section stays and takes the references of the others.
 *
 * @param sectionEntries - The entries by section, updated in place. A section left with no entries is removed.
 */
function mergeRepeatedIssues(sectionEntries: Map<SectionDefinition, SectionEntry[]>): void {
  const firstEntries = new Map<string, SectionEntry>();
  for (const section of SECTIONS) {
    const list = sectionEntries.get(section) ?? [];
    const kept = list.filter((sectionEntry) => {
      if (sectionEntry.issue === undefined) {
        return true;
      }

      const firstEntry = firstEntries.get(sectionEntry.issue);
      if (!firstEntry) {
        firstEntries.set(sectionEntry.issue, sectionEntry);
        return true;
      }

      firstEntry.breakingNotes.push(...sectionEntry.breakingNotes);
      firstEntry.credits.push(...sectionEntry.credits);
      firstEntry.references = [...new Set([...firstEntry.references, ...sectionEntry.references])];
      return false;
    });

    if (kept.length === 0) {
      sectionEntries.delete(section);
    } else {
      sectionEntries.set(section, kept);
    }
  }
}

function toEntryBlock(sectionEntry: SectionEntry, repositoryUrl: null | string | undefined): string {
  const line = `- ${renderPullRequestCredits(linkTrailingIssueReferences(toEntryLine(sectionEntry), repositoryUrl), sectionEntry.credits)}`;
  return [line, ...renderBreakingChangeNotes(sectionEntry.breakingNotes, repositoryUrl)].join('\n');
}

function toEntryLine(sectionEntry: SectionEntry): string {
  return sectionEntry.references.length === 0 ? sectionEntry.text : `${sectionEntry.text} (${sectionEntry.references.join(', ')})`;
}

function toNonBreakingSection(type: string, scope: string, description: string): null | SectionDefinition {
  if (scope === DEPENDENCIES_SCOPE && ADVISORY_ONLY_DESCRIPTION_REG_EXP.test(description)) {
    return null;
  }

  const section = toTypeSection(type);
  return section && DEVELOPER_SCOPES.has(scope) ? DEVELOPER_SECTION : section;
}

function toSummaryLine(sectionEntries: ReadonlyMap<SectionDefinition, readonly SectionEntry[]>, maintenanceCount: number): string {
  const phrases = SECTIONS
    .map((section) => ({ count: sectionEntries.get(section)?.length ?? 0, section }))
    .filter(({ count }) => count > 0)
    .map(({ count, section }) => countPhrase(count, section));
  const isOne = maintenanceCount === 1;
  const maintenance = maintenanceCount === 0
    ? ''
    : ` ${String(maintenanceCount)} maintenance ${isOne ? 'commit' : 'commits'} (tests, build, CI, refactoring, dependencies) ${isOne ? 'is' : 'are'} not listed.`;

  if (phrases.length > 0) {
    return `This release has ${joinPhrases(phrases)}.${maintenance}`;
  }

  return maintenanceCount === 0 ? 'This release has no changes.' : `This release has maintenance changes only.${maintenance}`;
}

function toTypeSection(type: string): null | SectionDefinition {
  const section = SECTIONS_BY_TYPE.get(type);
  if (section) {
    return section;
  }

  return MAINTENANCE_COMMIT_TYPES.has(type) ? null : OTHER_SECTION;
}
