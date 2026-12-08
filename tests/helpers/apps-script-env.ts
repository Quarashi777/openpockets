import fs from 'node:fs';
import vm from 'node:vm';

/** The globals of a vm context that ran the app's dist/*.js: its top-level functions and constants (see scripts/generate-test-types.ts). */
export type AppServer = typeof AppServerGlobals;
/**
 * Every function of T with its arguments loosened to optional unknowns and its result kept: for tests that call internal
 * functions with partial rows, raw AI values or fewer arguments on purpose.
 */
export type Loosened<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: { [I in keyof A]?: unknown }) => R : T[K] };

// Script Properties default to empty, so the receipt writer (src/ReceiptService.ts) stays off in every test that does not set it.
const EMPTY_PROPERTIES = { getScriptProperties: () => ({ getProperty: () => null }) };

// The context is typed as the globals the scripts define together with the mocks passed in.
function loadAppsScript<Globals = AppServer, Mocks extends object = {}>(files: string[], globals: Mocks = {} as Mocks): Globals & Mocks {
  const context = vm.createContext({ PropertiesService: EMPTY_PROPERTIES, ...globals });

  for (const file of files) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }

  return context as Globals & Mocks;
}

export { loadAppsScript };
