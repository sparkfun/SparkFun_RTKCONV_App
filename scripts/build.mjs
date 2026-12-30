/*
 * build.mjs: packs the App into one HTML file and a Zip file.
 *
 *   build/rtkconv.js + .wasm   from build-engine.sh
 *   src/*                      the page
 *   dist/site/index.html       the complete App: compressed engine and all scripts inside it
 *   dist/SparkFun_RTKCONV_App.zip   the same page with the README and license, for offline use
 *
 * Needs Node.js 22 or later. No packages to install.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n');
const { makeZip } = createRequire(import.meta.url)('../src/zip.js');
const { version } = JSON.parse(read('package.json'));

// GitHub Actions sets these. A release is built from its tag, which must match the version the App shows
const { GITHUB_REF_TYPE, GITHUB_REF_NAME } = process.env;
if (GITHUB_REF_TYPE === 'tag' && GITHUB_REF_NAME !== `v${version}`) {
    throw new Error(`The release tag is ${GITHUB_REF_NAME}, but the version in package.json is ${version}. The tag must be v${version}.`);
}

const pack = (data) => gzipSync(data, { level: 9 }).toString('base64');
const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

// The worker is one script: a worker started from inside the page inherits the
// page's Content Security Policy, which a separate worker file would not
const worker = [read('build/rtkconv.js'), read('src/converter.js'), read('src/zip.js'), read('src/worker.js')].join('\n;\n');
const script = `\n${read('src/converter.js')}\n${read('src/app.js').replace("'use strict';", '')}`;
const style = `\n${read('src/style.css')}`;
if (script.includes('</script')) throw new Error('</script in the page script');

// connect-src 'none' makes the browser itself refuse any attempt to send data anywhere
const policy = [
    "default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'", 'img-src data:',
    'worker-src blob:', `style-src ${hash(style)}`, `script-src ${hash(script)} blob: 'wasm-unsafe-eval'`,
].join('; ');

const logo = `data:image/png;base64,${readFileSync(`${root}src/logo.png`).toString('base64')}`;

// The license must come with the compiled App, so the page shows LICENSE.md as plain text
const license = read('LICENSE.md').replace(/^```\n/gm, '').replace(/`/g, '').replace(/\[(.+?)\]\((.+?)\)/g, '$1 ($2)')
    .trim().replace(/&/g, '&amp;').replace(/</g, '&lt;');

const parts = {
    '<!--ICON-->': logo,
    '<!--LOGO-->': logo,
    '<!--CSP-->': `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<!--STYLE-->': `<style>${style}</style>`,
    '<!--VERSION-->': version,
    '<!--LICENSE-->': license,
    '<!--SCRIPT-->': [
        `<script type="text/plain" id="engine-script">${pack(worker)}</script>`,
        `<script type="text/plain" id="engine-wasm">${pack(readFileSync(`${root}build/rtkconv.wasm`))}</script>`,
        `<script>${script}</script>`,
    ].join('\n'),
};
let html = read('src/index.html');
for (const [mark, text] of Object.entries(parts)) {
    if (html.split(mark).length !== 2) throw new Error(`${mark} must be in index.html once`);
    html = html.replace(mark, () => text);
}

rmSync(`${root}dist`, { recursive: true, force: true });
mkdirSync(`${root}dist/site`, { recursive: true });
writeFileSync(`${root}dist/site/index.html`, html);
const zip = await makeZip(['index.html', 'README.md', 'LICENSE.md'].map((name) => ({
    name: `SparkFun_RTKCONV_App/${name}`,
    data: new Uint8Array(name === 'index.html' ? Buffer.from(html) : readFileSync(root + name)),
})));
writeFileSync(`${root}dist/SparkFun_RTKCONV_App.zip`, Buffer.from(await zip.arrayBuffer()));
console.log(`dist/site/index.html ${html.length} bytes, dist/SparkFun_RTKCONV_App.zip ${zip.size} bytes`);
