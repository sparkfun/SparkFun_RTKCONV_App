/*
 * Converts sample logs with the compiled engine and compares the output, byte for
 * byte, with the files that PyRTKLIB (the Python RTKCONV) makes from the same logs.
 * The only line that may differ is the one with the program name and run time.
 */
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { inflateRawSync } = require('node:zlib');

const root = path.join(__dirname, '..');
const { convertLog, detectFormat, safeOutputPath } = require('../src/converter.js');
const { makeZip } = require('../src/zip.js');
const createRtkconv = require('../build/rtkconv.js');

const wasm = readFileSync(path.join(root, 'build/rtkconv.wasm'));
const sample = (name) => readFileSync(path.join(__dirname, 'data', name));
const body = (data) => Buffer.from(data).toString('latin1').split('\n').filter((l) => !l.includes('PGM / RUN BY / DATE')).join('\n');

function convert(name, options, outputs) {
    const paths = Array.from({ length: 9 }, (_, i) => outputs[i] ?? '');
    return convertLog(createRtkconv, wasm, { files: [{ name, data: sample(name) }], format: detectFormat(name), options, outputs: paths });
}

test('RTCM 3 to RINEX 3.04 matches PyRTKLIB', async () => {
    const result = await convert('stonehenge.rtcm3', [['trtcm', 0, '2026/6/20 23:59:42']], ['a.obs', 'a.nav']);
    assert.equal(result.status, 1);
    assert.deepEqual(result.files.map((f) => f.name).sort(), ['a.nav', 'a.obs']);
    for (const f of result.files) assert.equal(body(f.data), body(sample(f.name.replace('a.', 'stonehenge.'))));
});

test('u-blox to RINEX 2.11 with options matches PyRTKLIB', async () => {
    const options = [['rnxver', 0, 211], ['tint', 0, 10], ['name', 0, 'P. Observer'], ['navsys', 0, 1]];
    const result = await convert('ublox.ubx', options, { 0: 'a.obs', 1: 'a.nav', 8: 'a.sbs' });
    assert.equal(result.files.length, 3);
    for (const f of result.files) assert.equal(body(f.data), body(sample(f.name.replace('a.', 'ublox.'))));
});

test('invalid options are refused', async () => {
    await assert.rejects(convert('ublox.ubx', [['nonsense', 0, 1]], ['a.obs']), /Invalid option/);
});

test('output names stay inside the Zip file', () => {
    assert.equal(safeOutputPath('C:\\x\\..\\..\\y/%Y.obs'), 'C_/x/y/%Y.obs');
});

test('Zip files hold the original bytes', async () => {
    const data = sample('ublox.obs');
    const zip = Buffer.from(await (await makeZip([{ name: 'ü.obs', data }])).arrayBuffer());
    const packed = zip.readUInt32LE(18);
    const start = 30 + zip.readUInt16LE(26);
    assert.deepEqual(inflateRawSync(zip.subarray(start, start + packed)), data);
});

test('the page shows the full license', () => {
    const html = readFileSync(path.join(root, 'dist/site/index.html'), 'utf8');
    for (const text of ['SparkFun Electronics', 'T. Takasu', 'Emscripten authors', 'Rich Felker'])
        assert.match(html, new RegExp(`<pre[^>]*>[^<]*Copyright [^<]*${text}`), text);
    assert.equal(html.match(/THIS SOFTWARE IS PROVIDED BY/g).length, 2);
});

test('the page cannot send data anywhere', () => {
    const html = readFileSync(path.join(root, 'dist/site/index.html'), 'utf8');
    assert.match(html, /Content-Security-Policy" content="[^"]*connect-src 'none'/);
    assert.match(html, /form-action 'none'/);
    for (const name of ['app.js', 'worker.js', 'converter.js', 'zip.js']) {
        const source = readFileSync(path.join(root, 'src', name), 'utf8');
        assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|indexedDB|console\./, name);
    }
});
