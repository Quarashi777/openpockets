import assert from 'node:assert/strict';
import test from 'node:test';
import { findEncodingProblems } from '../scripts/check-encoding.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);
// The mojibake samples are made here (UTF-8 bytes read as Latin-1 / Windows-1252) so no file holds them literally.
const asLatin1 = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const asCp1252 = (text: string) => new TextDecoder('windows-1252').decode(Buffer.from(text, 'utf8'));

test('correct Japanese, Thai, English and accented text pass', () => {
  for (const text of [
    '（削除済み。最後に残っていたコミットは 0e5b8b6）',
    'บันทึกรายการ ค่าอาหาร งานฝีมือ',
    'Encoding check of every text file',
    'café naïve façade Zürich São Paulo',
    '© 2026 ±5° €100 “quoted” — 50% × 2 ÷ 3 « » ¿Qué?',
    'emoji 🧾 and full-width ＡＢＣ１２３'
  ]) assert.deepEqual(findEncodingProblems(utf8(text + '\n')), [], text);
});

test('Japanese and Thai read as Latin-1 or Windows-1252 are found with their line', () => {
  for (const original of ['（削除済み。', 'ค่าอาหาร', 'บัญชี', 'é']) {
    for (const broken of [asLatin1(original), asCp1252(original)]) {
      const problems = findEncodingProblems(utf8('first line\nok ' + broken + ' ok\n'));
      assert.equal(problems.length, 1, broken);
      assert.match(problems[0], /^line 2: mojibake/);
    }
  }
});

test('only the broken lines of a file are reported', () => {
  const problems = findEncodingProblems(utf8(['ข้อความ', asCp1252('ค่าอาหาร'), 'ปกติ', asLatin1('日本語'), ''].join('\n')));
  assert.deepEqual(problems.map((problem) => problem.split(':')[0]), ['line 2', 'line 4']);
});

test('a BOM, the replacement character and bytes that are not UTF-8 are reported', () => {
  assert.deepEqual(findEncodingProblems(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), ['UTF-8 BOM']);
  assert.deepEqual(findEncodingProblems(utf8('a\nb \uFFFD\n')), ['line 2: replacement character U+FFFD']);
  assert.deepEqual(findEncodingProblems(new Uint8Array([0x61, 0xff, 0x62])), ['not valid UTF-8']);
});
