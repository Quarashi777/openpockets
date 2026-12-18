import fs from 'node:fs';
import vm from 'node:vm';

/** The globals of a vm context that ran the app's dist/*.js: its top-level functions and constants (see scripts/generate-test-types.ts). */
export type AppServer = typeof AppServerGlobals;
/**
 * Every function of T with its arguments loosened to optional unknowns and its result kept: for tests that call internal
 * functions with partial rows, raw AI values or fewer arguments on purpose.
 */
export type Loosened<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: { [I in keyof A]?: unknown }) => R : T[K] };

// User properties default to empty. Script Properties throw: the app never reads them (docs/design/hosted-app.md 2), and a
// test that passes its own PropertiesService has no getScriptProperties at all.
const EMPTY_PROPERTIES = { getUserProperties: () => ({ getProperty: () => null }), getScriptProperties: () => { throw new Error('Script Properties must not be read'); } };

// The context is typed as the globals the scripts define together with the mocks passed in.
function loadAppsScript<Globals = AppServer, Mocks extends object = {}>(files: string[], globals: Mocks = {} as Mocks): Globals & Mocks {
  // Drive search finds no OpenPockets data unless a test says otherwise (findDataSpreadsheet_ looks when no id is stored).
  const noFiles = () => ({ hasNext: () => false, next: () => { throw new Error('no file'); } });
  const drive = (globals as { DriveApp?: Record<string, unknown> }).DriveApp;
  if (drive && !('getFilesByName' in drive)) drive.getFilesByName = noFiles;
  const DriveApp = drive || { getFilesByName: noFiles };
  const context = vm.createContext({ PropertiesService: EMPTY_PROPERTIES, ...globals, DriveApp });

  for (const file of files) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }

  return context as Globals & Mocks;
}

export { loadAppsScript };
