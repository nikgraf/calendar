import { THEMES } from '@calendar/core';
import icon from '../../../../brand/icons/maytide.svg?raw';

/** What the browser tab says once the sign-in's outcome is known. */
export interface ClosingMessage {
  readonly text: string;
  readonly title: string;
}

const escapeHtml = (text: string): string =>
  text.replaceAll(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const colors = (theme: keyof typeof THEMES): string => {
  const { canvas, text, 'text-secondary': secondary } = THEMES[theme];
  return `--canvas: ${canvas}; --text: ${text}; --secondary: ${secondary};`;
};

// Inlined, like everything on the page: the loopback server is gone once it
// has answered. The system font, because Inter alone would be 350 KB.
const ICON = `data:image/svg+xml;base64,${Buffer.from(icon).toString('base64')}`;

/** The page the browser tab shows once the sign-in's outcome is known. */
export const closingPage = ({ text, title }: ClosingMessage): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Maytide</title>
<style>
  :root { ${colors('light')} }
  @media (prefers-color-scheme: dark) { :root { ${colors('dark')} } }
  body {
    align-items: center; background: var(--canvas); box-sizing: border-box; color: var(--text);
    display: flex; flex-direction: column; font-family: system-ui, sans-serif;
    justify-content: center; margin: 0; min-height: 100vh; padding: 24px 24px 10vh;
    text-align: center;
  }
  img { height: 84px; margin-bottom: 14px; width: 84px; }
  h1 { font-size: 22px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.2; margin: 0; }
  p {
    color: var(--secondary); font-size: 14px; line-height: 1.5; margin: 6px 0 0;
    max-width: 360px; text-wrap: balance;
  }
</style>
</head>
<body>
  <img alt="" src="${ICON}">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(text)}</p>
  <script>setTimeout(() => window.close(), 1500)</script>
</body>
</html>`;
