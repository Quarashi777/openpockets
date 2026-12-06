// Encoding check of every text file Git tracks (npm run lint runs it): each must be UTF-8 without a BOM and free of
// mojibake. Mojibake here is UTF-8 that was read as Latin-1 / Windows-1252 and written back, e.g. Japanese "（削" turning
// into "ï¼å" or Thai "ก" into "à¸\u0081". Such a run is found by encoding it back to single bytes: if those bytes are
// valid UTF-8 for non-ASCII text, the run was mojibake. Correct Japanese, Thai and English never match, because their
// characters are outside the Latin-1 range, and a single accented letter (café) does not decode as UTF-8.
// Limits: only the Latin-1 / Windows-1252 kind is found (text read as Shift_JIS or Windows-874 is not), and a correct
// letter in À-ß or × followed by a Windows-1252 symbol (e.g. ß + “) is reported. UTF-16 files count as binary.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Windows-1252 characters in 0x80-0x9F that differ from Latin-1, keyed by the character, valued by the byte.
const CP1252: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a,
  '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f
};
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
// Files that already had a BOM when this check was added; listed rather than changed (remove an entry once its BOM is gone).
const KNOWN_BOM = new Set(['docs/07-implementation-plan.md']);

function byteOf(char: string): number | undefined {
  const code = char.codePointAt(0)!;
  if (code >= 0x80 && code <= 0xff) return code;
  return CP1252[char];
}

/** Problems in one file's bytes: not UTF-8, a BOM, U+FFFD, or mojibake runs (with their line numbers). */
export function findEncodingProblems(bytes: Uint8Array): string[] {
  let text: string;
  try {
    text = strictUtf8.decode(bytes);
  } catch {
    return ['not valid UTF-8'];
  }
  const problems: string[] = [];
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) problems.push('UTF-8 BOM');
  text.split('\n').forEach((line, index) => {
    if (line.includes('\uFFFD')) problems.push(`line ${index + 1}: replacement character U+FFFD`);
    // Runs of characters that have a single-byte form; a run of 2+ that decodes as UTF-8 to non-ASCII is mojibake.
    let run: number[] = [];
    let found = '';
    for (const char of line + '\n') {
      const byte = byteOf(char);
      if (byte !== undefined) { run.push(byte); continue; }
      if (run.length >= 2) {
        for (let start = 0; start < run.length - 1 && !found; start += 1) {
          for (let end = run.length; end - start >= 2; end -= 1) {
            try {
              const decoded = strictUtf8.decode(new Uint8Array(run.slice(start, end)));
              if (/[^\x00-\x7f]/.test(decoded)) { found = decoded; break; }
            } catch { /* not UTF-8: try a shorter slice */ }
          }
        }
      }
      run = [];
      if (found) break;
    }
    if (found) problems.push(`line ${index + 1}: mojibake (reads as "${found}")`);
  });
  return problems;
}

/** Tracked and new, not ignored files that are text (no NUL byte), relative to the project root. */
function trackedTextFiles(root: string): string[] {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
    .filter((file) => fs.existsSync(path.join(root, file)) && !fs.readFileSync(path.join(root, file)).includes(0));
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..');
  const files = trackedTextFiles(root);
  const failures = [...new Set(files)].flatMap((file) => findEncodingProblems(fs.readFileSync(path.join(root, file))).filter((problem) => !(problem === 'UTF-8 BOM' && KNOWN_BOM.has(file))).map((problem) => `${file}: ${problem}`));
  if (failures.length) {
    console.error(failures.join('\n'));
    throw new Error(`Encoding check failed in ${failures.length} place(s). Edit Japanese/Thai files only as UTF-8 without BOM (README.md, "File encoding").`);
  }
  console.log(`encoding verified ${files.length} text files`);
}
