#!/usr/bin/env node
/**
 * Build the single-file site.   node build.mjs
 *
 * Inlines the stylesheet, the woff2 fonts and the two scripts into dist/index.html:
 * one self-contained file that runs on any static host, no server, no bundler,
 * no dependencies. Node 18+ only.
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

// 1. fonts → @font-face with data URIs so the page makes zero external requests
const faces = JSON.parse(read('faces.json'));
const fontCss = faces
    .map((face) => {
        const b64 = readFileSync(join(root, face.file)).toString('base64');
        return (
            "@font-face{font-family:'IBM Plex Sans Arabic';font-style:normal;" +
            `font-weight:${face.weight};font-display:swap;` +
            `src:url(data:font/woff2;base64,${b64}) format('woff2');` +
            `unicode-range:${face.unicode_range}}`
        );
    })
    .join('\n');

const styles = `${fontCss}\n${read('styles.css')}`;
const mock = read('mock-backend.js').replace('__DEPTS__', read('departments.json').trim());
const app = read('app.js');

let html = read('index.html');
html = html.replace('<link rel="stylesheet" href="./src/styles.css" />', () => `<style>\n${styles}</style>`);
html = html.replace('<script src="./src/mock-backend.js"></script>', () => `<script>\n${mock}</script>`);
html = html.replace('<script src="./src/app.js"></script>', () => `<script>\n${app}</script>`);

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/index.html'), html, 'utf8');

// The combined chat + NAWAH workspace is a second static entry point.
copyFileSync(join(root, 'studio.html'), join(root, 'dist/studio.html'));
copyFileSync(join(root, 'runtime-config.js'), join(root, 'dist/runtime-config.js'));

const kb = (s) => `${(Buffer.byteLength(s, 'utf8') / 1024).toFixed(1)} KB`;
console.log(`dist/index.html  ${kb(html)}`);
console.log(`  styles ${kb(styles)} · mock ${kb(mock)} · app ${kb(app)}`);
