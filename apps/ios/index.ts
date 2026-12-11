// First import, deliberately: installs the Web Crypto polyfill that shared
// code (event ids) needs before anything else is evaluated.
import './src/polyfills.ts';
// Second: its evaluation is when the app's JavaScript started (Settings ›
// Advanced › Diagnostics › Launches).
import './src/launchTiming.ts';
// Defines the background task during evaluation, before any component
// mounts: iOS may launch the app just to run it.
import './src/backgroundTask.ts';
// Sends the answers given with an invitation notification's buttons: iOS
// may launch the app without a window just for one.
import './src/invitationAnswers.ts';
// Expo Router mounts the `app/` tree (`app/_layout.tsx` holds the providers).
import 'expo-router/entry';
