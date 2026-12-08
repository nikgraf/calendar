/**
 * Draws the capture image cases: each `capture-images/<id>.html` (and
 * `capture-images/blind/<id>.html`) shot as the image a person would paste
 * or share, beside it as `<id>.png` or `<id>.jpg`, and the text a perfect
 * reader would read off it written into `<id>.json` as its `text` (the
 * page's visible text, in the page's order).
 *
 *   pnpm --filter @calendar/desktop bench:capture-images [<id> …]
 *
 * A page says how it is shot in `<meta name="capture-frame">`: its size in
 * points, the scale and the format, e.g. `393x852@3 png` for an iPhone
 * screen or `1008x1344@1.5 jpeg` for a photo. A photo is a JPEG at 80, as
 * a camera's file is lossy; a screenshot is a PNG. The images are
 * committed with the cases, so a run reads the same pixels on every Mac
 * whatever fonts it has: draw them again only when a page changes, and
 * look at each before committing it.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { app, BrowserWindow } from 'electron';

const DIR = join(import.meta.dirname, 'capture-images');
const FRAME = /^(\d+)x(\d+)@([\d.]+) (png|jpeg)$/u;
const JPEG_QUALITY = 80;

// No Keychain prompt for a cookie store nobody reads, and no Dock icon.
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('force-color-profile', 'srgb');

const pagesIn = (dir) => {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.html'))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
};

/** Puts `text` into the case file's `text` line, the rest of the file as it was. */
const writeText = (casePath, text) => {
  const source = readFileSync(casePath, 'utf8');
  JSON.parse(source);
  const line = /^ {2}"text": .*,$/mu;
  if (!line.test(source)) {
    throw new Error(`${basename(casePath)} has no "text" line to fill`);
  }
  writeFileSync(
    casePath,
    source.replace(line, () => `  "text": ${JSON.stringify(text)},`),
  );
};

/** The page's visible text: lines trimmed, no blank runs, as a reader lists what it sees. */
const tidy = (text) =>
  text
    .split('\n')
    .map((line) => line.replaceAll(/\s+/gu, ' ').trim())
    .filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== ''))
    .join('\n')
    .trim();

const shoot = async (win, page) => {
  await win.loadFile(page);
  const contents = win.webContents;
  const frame = await contents.executeJavaScript(
    `document.querySelector('meta[name="capture-frame"]')?.content ?? ''`,
  );
  const match = FRAME.exec(frame);
  if (match === null) {
    throw new Error(`${basename(page)}: no capture-frame like "393x852@3 png" (${frame})`);
  }
  const [, width, height, scale, format] = match;
  await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
    deviceScaleFactor: Number(scale),
    height: Number(height),
    mobile: false,
    width: Number(width),
  });
  await contents.executeJavaScript(
    'document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))',
  );
  const { data } = await contents.debugger.sendCommand('Page.captureScreenshot', {
    clip: { height: Number(height), scale: 1, width: Number(width), x: 0, y: 0 },
    format,
    ...(format === 'jpeg' ? { quality: JPEG_QUALITY } : {}),
  });
  const id = basename(page, '.html');
  const out = join(dirname(page), `${id}.${format === 'jpeg' ? 'jpg' : 'png'}`);
  writeFileSync(out, Buffer.from(data, 'base64'));
  writeText(
    join(dirname(page), `${id}.json`),
    tidy(await contents.executeJavaScript('document.body.innerText')),
  );
  return out;
};

const main = async () => {
  app.dock?.hide();
  const asked = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith('-') && !arg.endsWith('.mjs'));
  const pages = [...pagesIn(DIR), ...pagesIn(join(DIR, 'blind'))].filter(
    (page) => asked.length === 0 || asked.includes(basename(page, '.html')),
  );
  const win = new BrowserWindow({
    height: 900,
    paintWhenInitiallyHidden: true,
    show: false,
    webPreferences: { offscreen: true },
    width: 1200,
  });
  win.webContents.debugger.attach('1.3');
  for (const page of pages) {
    process.stdout.write(`${await shoot(win, page)}\n`);
  }
  process.stdout.write(`${String(pages.length)} drawn\n`);
};

// Electron emits 'ready' only after the main module finishes evaluating, so
// top-level-awaiting whenReady() deadlocks. Promise chain required.
// eslint-disable-next-line unicorn/prefer-top-level-await
void app
  .whenReady()
  .then(main)
  .then(() => {
    app.exit(0);
  })
  .catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    app.exit(1);
  });
