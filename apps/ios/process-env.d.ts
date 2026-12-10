// Expo declares `process` as `NodeJS.Process` (expo/types/metro-require.d.ts)
// and nothing here loads Node's types, so `process.env` was `any`: every
// `EXPO_PUBLIC_*` read is a string or undefined.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly [name: string]: string | undefined;
  }
  interface Process {
    readonly env: ProcessEnv;
  }
}
