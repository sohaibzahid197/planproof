// Seed data for the "acme-notes" sandbox repo. All issues are clearly marked as test data.

export const SANDBOX_NOTE = '_Seeded test data for the Planproof demo sandbox. Not a real project._';

export const LABELS = [
  { name: 'bug', color: 'd73a4a', description: "Something isn't working" },
  { name: 'enhancement', color: 'a2eeef', description: 'New feature or request' },
  { name: 'security', color: 'b60205', description: 'Security-sensitive: changes require the security owner' },
  { name: 'area/api', color: '1d76db', description: 'Backend / API' },
  { name: 'area/ui', color: '5319e7', description: 'Frontend / UI' },
  { name: 'area/docs', color: '0e8a16', description: 'Documentation' },
  { name: 'duplicate', color: 'cfd3d7', description: 'This issue already exists' },
];

export interface SeedIssue {
  title: string;
  labels: string[];
  body: string;
}

export const ISSUES: SeedIssue[] = [
  { title: 'Markdown export drops embedded images', labels: ['bug', 'area/api'], body: 'Exporting a note that contains images produces `![]()` with an empty src.' },
  { title: 'Search ignores accented characters', labels: ['bug', 'area/api'], body: 'Searching for "cafe" does not find notes containing "café".' },
  { title: 'Crash when a note title is empty', labels: ['bug', 'area/ui'], body: 'Saving a note with an empty title throws `TypeError: cannot read properties of undefined (reading "trim")`.' },
  { title: 'Keyboard shortcut for new note', labels: ['enhancement', 'area/ui'], body: 'Please add Ctrl/Cmd+N to create a new note.' },
  { title: 'Session token written to debug log', labels: ['bug', 'security', 'area/api'], body: 'With `DEBUG=1` the auth token appears in plain text in the logs.' },
  { title: 'Share links are guessable', labels: ['security', 'area/api'], body: 'Share IDs are sequential integers, so links can be enumerated.' },
  { title: '/notes endpoint times out with more than 1000 notes', labels: [], body: 'GET /notes takes over 30 s for accounts with 1000+ notes and then times out.' },
  { title: 'Dark mode: tag chips have low contrast', labels: [], body: 'Tag chip text on the dark theme has a contrast ratio of about 2.1:1.' },
  { title: 'Install guide still says Node 18', labels: [], body: 'The install guide mentions Node 18, but the project now needs Node 24.' },
  { title: 'API returns 500 for tag names with emoji', labels: [], body: '`POST /tags {"name": "🔥"}` returns HTTP 500.' },
  { title: 'Settings page overflows on mobile', labels: [], body: 'On a 375 px wide screen the settings page scrolls horizontally.' },
  { title: 'Typo in CONTRIBUTING: "recieve"', labels: [], body: 'CONTRIBUTING.md says "recieve" instead of "receive".' },
  { title: 'Search can\'t find "é"', labels: [], body: 'Typing "é" in search returns nothing even though some notes contain it.' },
  { title: 'Export notes to PDF', labels: ['enhancement'], body: 'It would be great to export notes as PDF. Which page sizes would you support?' },
  { title: 'Sync conflict when editing on two devices', labels: ['bug', 'area/api'], body: 'Editing the same note on two devices at once loses one of the edits. No fix yet.' },
  { title: 'Proposal: plugin system', labels: ['enhancement'], body: 'Proposal for a plugin API so users can add custom note types.' },
];

/** PRs merged into release/2.0 (not main), so GitHub does not auto-close the issues. */
export const FIX_PRS = [
  { issue: 1, title: 'Fix image paths in Markdown export', file: 'src/export.ts', line: '// fix: keep image src when exporting (#1)' },
  { issue: 2, title: 'Normalize accents in search', file: 'src/search.ts', line: '// fix: normalize accents before matching (#2)' },
  { issue: 3, title: 'Guard against empty note titles', file: 'src/notes.ts', line: '// fix: guard empty titles (#3)' },
  { issue: 4, title: 'Add Cmd/Ctrl+N shortcut', file: 'src/shortcuts.ts', line: '// feat: Cmd/Ctrl+N creates a note (#4)', verb: 'Implements' },
  { issue: 5, title: 'Redact tokens from debug logs', file: 'src/log.ts', line: '// fix: redact tokens in debug logs (#5)' },
  { issue: 6, title: 'Use random share IDs', file: 'src/share.ts', line: '// fix: random share ids (#6)' },
];

export const FILES: Record<string, string> = {
  'README.md': `# Acme Notes\n\nA tiny note-taking app. **This repository is a seeded demo sandbox for [Planproof](https://github.com/sohaibzahid197/planproof).** All issues and pull requests are test data.\n`,
  'CHANGELOG.md': `# Changelog\n\nAll notable changes to this project are documented here.\n\n## [Unreleased]\n\n## [1.4.0] - 2026-10-02\n\n- Tags on notes\n- Faster startup\n`,
  'CONTRIBUTING.md': `# Contributing\n\nThanks for helping! Open an issue first, and you will recieve a reply within two days.\n`,
  'src/notes.ts': `export interface Note {\n  id: string;\n  title: string;\n  body: string;\n}\n\nexport function saveNote(note: Note): Note {\n  return { ...note, title: note.title.trim() };\n}\n`,
  'src/search.ts': `export function search(notes: { body: string }[], q: string) {\n  return notes.filter((n) => n.body.includes(q));\n}\n`,
  'src/export.ts': `export function toMarkdown(body: string): string {\n  return body;\n}\n`,
  'src/shortcuts.ts': `export const shortcuts: Record<string, string> = {};\n`,
  'src/log.ts': `export function debug(...args: unknown[]) {\n  if (process.env.DEBUG) console.log(...args);\n}\n`,
  'src/share.ts': `let next = 1;\nexport function shareId(): string {\n  return String(next++);\n}\n`,
};
