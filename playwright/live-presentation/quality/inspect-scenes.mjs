/** Offline check of an authorized local scene snapshot. Never fetch missing private content. */
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import { build } from 'vite';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const args = process.argv.slice(2).map((file) => resolve(file));

// Tailwind resolves its theme relative to the Web checkout.
process.chdir(root);

if (!args.length) throw new Error('Pass one or more paths to scene.json. Output goes in an adjacent browser/ folder.');
const scratch = await mkdtemp(join(tmpdir(), 'presentation-preview-'));

async function bundle() {
  const entry = 'virtual:offline-presentation.tsx';
  const api = 'virtual:unavailable-transport';
  const result = await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    resolve: { dedupe: ['react', 'react-dom'] },
    plugins: [{
      name: 'local-presentation',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === entry || id === join(root, entry)) return join(root, entry);
        if (id === './presentation-client' && importer?.endsWith('/ServerSlideCanvas.tsx')) return api;
      },
      load(id) {
        if (id === api) return 'export function getArtifactScene(){throw Error("No transport")} export const getArtifactAsset=getArtifactScene';
        if (id !== join(root, entry)) return;
        return [
          'import { createRoot } from "react-dom/client";',
          'import { flushSync } from "react-dom";',
          'import ServerSlideCanvas, {ServerSlideSceneProvider as Provider} from "./src/components/presentation/ServerSlideCanvas";',
          'import "./src/components/presentation/presentation.css";',
          'const root = createRoot(document.getElementById("host"));',
          'window.draw = (scene, id, index) => {',
          ' const scope = {workspaceId:"local", pageId:"local"};',
          ' const ref = {workspaceId:"local", id, version:1};',
          ' const deck = {...ref, scene:{...ref, value:scene}};',
          ' flushSync(() => root.render(<Provider key={id} deck={deck} scope={scope}>',
          '   <div id="full" style={{width:1280}}><ServerSlideCanvas index={index}/></div>',
          '   <div id="thumb" style={{width:256}}><ServerSlideCanvas index={index} miniature/></div>',
          ' </Provider>));',
          '};',
        ].join('\n');
      },
    }],
    build: {
      outDir: scratch,
      write: false,
      lib: { entry, name: 'OfflineCanvas', formats: ['iife'] },
    },
  });

  return (Array.isArray(result) ? result[0] : result).output;
}

function geometry(canvas) {
  const problems = [];
  const excess = (kind, index, x, y) => {
    if (x > 1.5 || y > 1.5) problems.push({ kind, index, x, y });
  };

  canvas.querySelectorAll('p').forEach((p, i) => {
    excess('text', i, p.scrollWidth - p.clientWidth, p.scrollHeight - p.clientHeight);
  });
  canvas.querySelectorAll('foreignObject').forEach((object, i) => {
    const area = object.getBoundingClientRect();
    const content = object.firstElementChild.getBoundingClientRect();

    excess('exhibit', i, content.right - area.right, content.bottom - area.bottom);
  });
  return { width: canvas.offsetWidth, height: canvas.offsetHeight, problems };
}

let browser;
try {
  const output = await bundle();

  browser = await chromium.launch({ executablePath: chromium.executablePath() });
  const page = await browser.newPage({ viewport: { width: 1320, height: 920 }, offline: true });

  page.on('pageerror', (err) => console.error(err.name, err.message));
  await page.route('**/*', (route) => route.abort());
  await page.setContent('<style>body{margin:0}*{box-sizing:border-box}</style><div id="host"></div>');
  for (const file of output) {
    if (file.type === 'chunk') await page.addScriptTag({ content: file.code });
    if (file.fileName.endsWith('.css')) await page.addStyleTag({ content: String(file.source) });
  }

  let slides = 0;
  let issues = 0;

  for (const [index, input] of args.entries()) {
    const scene = JSON.parse(await readFile(input, 'utf8'));
    const dir = resolve(input, '..', 'browser');

    if (scene.slides.some((s) => s.elements.some((e) => e.kind === 'image')))
      throw new Error('Local review is for text and native exhibits only. Review private artwork through the authorized live canvas.');
    await mkdir(dir, { mode: 0o700 });
    const findings = [];

    for (let i = 0; i < scene.slides.length; i++) {
      await page.evaluate(async ([scene, id, i]) => {
        window.draw(scene, id, i);
        await document.fonts.ready;
      }, [scene, String(index), i]);
      for (const [name, prefix] of [['full', 'slide'], ['thumb', 'thumbnail']]) {
        const canvas = page.locator('#' + name + ' .ps-scene');
        const check = await canvas.evaluate(geometry);

        issues += check.problems.length;
        findings.push({ slide: i + 1, view: name, ...check });
        await canvas.screenshot({ path: join(dir, prefix + '-' + String(i + 1).padStart(3, '0') + '.png') });
      }

      slides++;
    }

    await writeFile(join(dir, 'fit.json'), JSON.stringify(findings, null, 2));
  }
  console.log(JSON.stringify({ decks: args.length, slides, issues }));
  if (issues) process.exitCode = 1;
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
