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

// A navigation file: header lines, then records with numbers in RINEX format
const field = (x) => x.toExponential(12).padStart(19);
const header = (version, type) => version.padStart(9).padEnd(20) + type.padEnd(40) + 'RINEX VERSION / TYPE\n' + ' '.repeat(60) + 'END OF HEADER\n';
const record = (start, indent, values) => {
    let text = start + values.slice(0, 3).map(field).join('');
    for (let i = 3; i < values.length; i += 4) text += '\n' + ' '.repeat(indent) + values.slice(i, i + 4).map(field).join('');
    return text + '\n';
};
const ephemeris = [1e-4, 1e-12, 0, 45, 10.5, 4.5e-9, 1, 1e-6, 1e-2, 5e-6, 5153.7, 432000, 1e-8, 2, -1e-8, 0.96, 250, 0.5, -8e-9,
    1e-10, 1, 2411, 0, 2, 0, -1e-8, 45, 432000, 4, 0, 0];

async function convertNav(name, text) {
    const job = { files: [{ name, data: Buffer.from(text) }], format: detectFormat(name), options: [['outiono', 0, 1]], outputs: ['', 'a.nav', '', '', '', '', '', '', ''] };
    const { files } = await convertLog(createRtkconv, wasm, job);
    const output = files.length ? Buffer.from(files[0].data).toString() : '';
    return { output, satellites: output.split('\n').filter((l) => /^[A-Z]\d\d /.test(l)).map((l) => l.slice(0, 3)) };
}

test('a RINEX 2 GPS navigation file converts', async () => {
    const text = header('2.11', 'N: GPS NAV DATA') + record(' 5 26  3 27  0  0  0.0', 3, ephemeris);
    assert.deepEqual((await convertNav('a.26n', text)).satellites, ['G05']);
});

test('RINEX 4 navigation: ionosphere records are read, unsupported records are skipped', async () => {
    const epoch = '2026 03 27 00 00 00';
    const text = header('4.00', 'NAVIGATION DATA     M: MIXED') +
        '> ION G05 LNAV\n' + record(`    ${epoch}`, 4, [1e-8, 2e-8, -3e-8, -4e-8, 5e4, 6e4, -7e4, -8e4]) +
        '> EPH G05 LNAV\n' + record(`G05 ${epoch}`, 4, ephemeris) +
        '> EPH G05 CNAV\n' + record(`G05 ${epoch}`, 4, [...ephemeris, 0, 0, 0, 0]) +
        '> EPH G07 LNAV\n' + record(`G07 ${epoch}`, 4, ephemeris);
    const { output, satellites } = await convertNav('a.rnx', text);
    assert.deepEqual(satellites, ['G05', 'G07']);
    assert.match(output, /^GPSA {4}\.1000D-07 {3}\.2000D-07 /m);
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
