import { createRoot } from 'react-dom/client';
import { App, SettingsApp } from './App.tsx';
import { isSettingsRoute } from './settingsPanes.ts';
import { applyThemeAttribute, followSystemColors } from './theme.ts';
import { watchPresses } from './ui/firstClick.ts';
import './App.css';

// Before the first paint, so the tokens resolve for the right appearance.
applyThemeAttribute();
followSystemColors();
watchPresses(window);

// One bundle, two windows: the main process loads the settings window at
// `#settings` (windows.ts); everything else is the calendar.
const root = document.querySelector('#root');
if (root) {
  createRoot(root).render(isSettingsRoute(window.location.hash) ? <SettingsApp /> : <App />);
}
