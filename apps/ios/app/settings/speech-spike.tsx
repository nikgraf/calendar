// Development only: a production bundle drops the branch, and the page with it.
export default __DEV__
  ? // eslint-disable-next-line typescript/no-require-imports -- deliberate: an import would stay in the bundle
    require('../../src/ui/settings/SpeechSpikePage.tsx').SpeechSpikePage
  : () => null;
