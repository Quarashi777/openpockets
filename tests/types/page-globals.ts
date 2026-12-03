// Values the tests themselves put on window inside the browser page (page.evaluate, waitForFunction, addInitScript).
// The client scripts' own globals come from their declarations (tests/types/client.generated.d.ts, src/client/*.d.ts).
// Declarations only; Node never runs this file.
export {};

declare global {
  /** tests/helpers/live-page.ts: hands a google.script.run call to the server code in Node. */
  var __server: (name: string, args: unknown[]) => Promise<unknown>;
  /** ai-settings: the fake apiRequest's calls and canned replies by function name; __hold delays a reply. */
  var calls: { name: string; args: unknown[] }[];
  var replies: Record<string, unknown>;
  var __hold: () => Promise<unknown>;
  /** transaction-form-flow */
  var analysisCalls: string[];
  var savedPayload: TransactionPayload;
  var releaseAnalysis: (value?: unknown) => void;
  /** premerge-regressions */
  var listQueries: ListTransactionsParams[];
  var resolvers: Record<string, (value: unknown) => void>;
  var okResult: (amount: number) => unknown;
  var button: () => { hidden: boolean | 'until-found'; disabled: boolean; text: string | null };
  var select: (name: string) => unknown;
  /** form-keyboard-bars */
  var seen: string[];
  var watching: number;
}
