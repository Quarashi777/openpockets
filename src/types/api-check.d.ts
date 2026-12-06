// Compile-time check of src/types/api.d.ts against the server code: every function in ServerApi exists as a global
// function with a signature that fits its entry (entries are properties, not methods, so the argument types are compared
// strictly). A missing function fails on the index below; a mismatched one is named in the error.
// It is a file of its own because it needs the server functions as globals: the tests' type check (tests/tsconfig.json)
// reads api.d.ts but sees the server functions only inside a namespace.
type ServerFunctionMismatch = { [K in keyof ServerApi]: (typeof globalThis)[K] extends ServerApi[K] ? never : K }[keyof ServerApi];
type AssertNoServerFunctionMismatch<T extends never> = T;
type ServerApiChecked = AssertNoServerFunctionMismatch<ServerFunctionMismatch>;
