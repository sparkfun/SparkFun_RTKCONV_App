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
const { convertLog, detectContents, detectFormat, safeOutputPath } = require('../src/converter.js');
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

test('the format is recognized from the contents', async () => {
    assert.equal(detectFormat('stonehenge.txt'), null);
    const noise = Uint8Array.from({ length: 200000 }, (_, i) => Math.imul(i + 1, 2654435761) >>> 24);
    const logs = [...['stonehenge.rtcm3', 'ublox.ubx', 'stonehenge.obs', 'stonehenge.nav'].map(sample), noise, new Uint8Array(0)];
    // RTCM 3, u-blox, RINEX, RINEX, not a log, empty
    assert.deepEqual(await detectContents(createRtkconv, wasm, logs), [1, 4, 15, 15, null, null]);
    // A log that starts in the middle of a message, with other data before it
    const mixed = Buffer.concat([Buffer.from('$GNGGA,,,*56\r\n'.repeat(500)), sample('ublox.ubx').subarray(1000)]);
    assert.deepEqual(await detectContents(createRtkconv, wasm, [mixed]), [4]);
});

test('Time Adjust moves u-blox epochs to whole seconds', async () => {
    const epochs = (r) => Buffer.from(r.files[0].data).toString().split('\n').filter((l) => l.startsWith('>')).map((l) => Number(l.slice(18, 29)));
    const plain = epochs(await convert('ublox.ubx', [], ['a.obs']));
    const adjusted = epochs(await convert('ublox.ubx', [['rcvopt', 0, '-TADJ=1']], ['a.obs']));
    assert.equal(adjusted.length, plain.length);
    assert.ok(plain.some((t) => t % 1 !== 0));
    assert.ok(adjusted.every((t) => t % 1 === 0));
});

test('the log file holds the messages, and the output stays the same', async () => {
    const data = Buffer.from(sample('ublox.ubx'));
    data[data.indexOf(Buffer.from([0xb5, 0x62, 0x02, 0x10])) + 20] ^= 0xff; // damage one message
    const job = { files: [{ name: 'a.ubx', data }], format: 4, options: [], outputs: ['a.obs', 'a.nav', '', '', '', '', '', '', ''] };
    const run = (level) => convertLog(createRtkconv, wasm, { ...job, log: level && { name: 'a.log', level, header: ['Header'] } });
    const [none, warnings, all] = [await run(0), await run(2), await run(3)];
    assert.ok(!none.log);
    for (const r of [warnings, all]) {
        const text = Buffer.from(r.log.data).toString();
        assert.match(text, /^Header\nResult: {5}converted\n/);
        assert.match(text, /^2 ubx checksum error: type=0210/m);
        assert.deepEqual(r.files.map((f) => body(f.data)), none.files.map((f) => body(f.data)));
    }
    assert.match(Buffer.from(all.log.data).toString(), /^3 decode_ubx: type=0210/m);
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
