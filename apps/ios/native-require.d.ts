// Metro types `require(path)` as `any`. The packages this app requires
// lazily (inside a try, so a binary without the native module answers
// "not here" instead of crashing at launch) return their own exports: each
// one is named here so the call is typed by the package it loads.
// Overloads on a string literal take precedence over Metro's `any` one.
declare namespace NodeJS {
  interface Require {
    (path: 'expo-background-task'): typeof import('expo-background-task');
    (path: 'expo-camera'): typeof import('expo-camera');
    (path: 'expo-clipboard'): typeof import('expo-clipboard');
    (path: 'expo-document-picker'): typeof import('expo-document-picker');
    (path: 'expo-file-system'): typeof import('expo-file-system');
    (path: 'expo-maps'): typeof import('expo-maps');
    (path: 'expo-notifications'): typeof import('expo-notifications');
    (path: 'expo-sharing'): typeof import('expo-sharing');
    (path: 'expo-task-manager'): typeof import('expo-task-manager');
    (path: 'react-native'): typeof import('react-native');
    // The pages only a development bundle has (app/settings/*-spike.tsx).
    (
      path: '../../src/ui/settings/ModelSpikePage.tsx',
    ): typeof import('./src/ui/settings/ModelSpikePage.tsx');
    (
      path: '../../src/ui/settings/SpeechSpikePage.tsx',
    ): typeof import('./src/ui/settings/SpeechSpikePage.tsx');
    /** Every file of a folder whose path matches, as Metro bundles it. */
    context: (
      folder: string,
      deep: boolean,
      matching: RegExp,
    ) => { (path: string): unknown; readonly keys: () => ReadonlyArray<string> };
  }
}

// Metro answers an imported image with its asset number, which `Image` takes
// as its `source`.
declare module '*.png' {
  const source: number;
  export default source;
}
