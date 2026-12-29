/*
 * converter.js: runs RTKLIB's convrnx() (WebAssembly) on the user's files.
 *
 * Used by the app's worker (worker.js) and by the Node.js tests. It has no
 * network access of any kind: input files are read in place from the user's
 * disk, and the output only ever exists in this worker's memory.
 */
'use strict';

/* RTKLIB stream formats (STRFMT_???) and the file extensions that select them */
const FORMATS = [
    { id: 1, name: 'RTCM 3', ext: ['rtcm3', 'rtcm', 'rtc', 'rt3'] },
    { id: 0, name: 'RTCM 2', ext: ['rtcm2'] },
    { id: 4, name: 'u-blox UBX', ext: ['ubx'] },
    { id: 12, name: 'Septentrio SBF', ext: ['sbf'] },
    { id: 14, name: 'Unicore', ext: ['unc'] },
    { id: 2, name: 'NovAtel OEM', ext: ['gps'] },
    { id: 5, name: 'Swift Navigation SBP', ext: ['sbp'] },
    { id: 6, name: 'Hemisphere', ext: ['bin'] },
    { id: 7, name: 'SkyTraq', ext: ['stq'] },
    { id: 8, name: 'Javad', ext: ['jps'] },
    { id: 9, name: 'NVS BINR', ext: ['nvs'] },
    { id: 10, name: 'BINEX', ext: ['bnx', 'binex'] },
    { id: 11, name: 'Trimble RT17', ext: ['rt17'] },
    { id: 15, name: 'RINEX', ext: ['obs', 'rnx', 'nav'] },
];

/* Format from a file name, as convbin does. Returns null if unknown */
function detectFormat(fileName) {
    const dot = fileName.lastIndexOf('.');
    if (dot < 0) return null;
    const ext = fileName.slice(dot + 1).toLowerCase();
    const format = FORMATS.find((f) => f.ext.includes(ext));
    if (format) return format.id;
    if (/^\d\d[on]$/.test(ext)) return 15; // RINEX 2 names: .26o, .26n
    if (/^\d\d_$/.test(ext)) return 12; // Septentrio names: .26_
    return null;
}

/* A name that is safe to use inside the virtual file system. RTKLIB replaces
 * % keywords and expands * in input names */
function safeInputName(name) {
    return name.replace(/[%*?/\\\x00-\x1f]/g, '_').replace(/^\.+/, '_').slice(-200) || 'input';
}

/* Relative path without "..", drive letters or empty parts. % keywords are kept */
function safeOutputPath(path) {
    return path.replace(/\\/g, '/').split('/')
        .map((p) => p.trim().replace(/[<>:"|?*\x00-\x1f]/g, '_'))
        .filter((p) => p && !/^\.+$/.test(p)).join('/');
}

function listFiles(FS, dir, prefix = '') {
    const out = [];
    for (const name of FS.readdir(dir)) {
        if (name === '.' || name === '..') continue;
        const path = `${dir}/${name}`;
        if (FS.isDir(FS.stat(path).mode)) out.push(...listFiles(FS, path, `${prefix}${name}/`));
        else out.push({ path, name: prefix + name });
    }
    return out;
}

/*
 * Convert one log (or several files that form one log).
 *   createModule  Emscripten factory (rtkconv.js)
 *   wasmBinary    contents of rtkconv.wasm
 *   job           { files: [{ name, data }], format, options: [[key, index, value]...],
 *                   outputs: [9 paths, '' for none] }
 *                 data is a Blob/File in the browser and a Uint8Array in Node.js
 *   onProgress    called with { message, fraction }
 * Returns { status, start, end, message, files: [{ name, data }] }
 *   status        as convrnx(): 1 ok, 0 error
 */
async function convertLog(createModule, wasmBinary, job, onProgress = () => {}) {
    let message = '';
    let bytesRead = 0;
    const totalBytes = job.files.reduce((n, f) => n + (f.data.size ?? f.data.length), 0);
    const quiet = () => {}; // nothing about the data may reach the browser console

    const module = await createModule({
        wasmBinary,
        print: quiet,
        printErr: quiet,
        onProgress: (text) => {
            message = text;
            // The log is read twice: a scan for the signals it holds, then the conversion
            const fraction = totalBytes ? Math.min(0.99, bytesRead / (2 * totalBytes)) : 0;
            onProgress({ message: text, fraction });
        },
    });
    const { FS, WORKERFS } = module;

    FS.mkdir('/in');
    FS.mkdir('/out');
    const names = new Set();
    const inputs = job.files.map((f) => {
        let name = safeInputName(f.name);
        for (let i = 2; names.has(name.toLowerCase()); i++) name = `${i}_${safeInputName(f.name)}`;
        names.add(name.toLowerCase());
        return { name, data: f.data };
    });
    if (typeof Blob !== 'undefined' && inputs[0].data instanceof Blob) {
        // WORKERFS reads from the user's file as needed; the file isn't copied into memory
        FS.mount(WORKERFS, { blobs: inputs }, '/in');
        const read = WORKERFS.stream_ops.read;
        const ops = Object.assign({}, WORKERFS.stream_ops, {
            read: (...args) => { const n = read(...args); bytesRead += n; return n; },
        });
        for (const f of inputs) FS.lookupPath(`/in/${f.name}`).node.stream_ops = ops;
    } else {
        for (const f of inputs) FS.writeFile(`/in/${f.name}`, f.data);
    }
    FS.chdir('/in'); // so that the RINEX "log:" comment is the file name alone

    const set = (key, index, value) =>
        module.ccall('app_set', 'number', ['string', 'number', 'string'], [key, index, String(value)]);

    module.ccall('app_reset', null, [], []);
    for (const [key, index, value] of job.options) {
        if (!set(key, index, value)) throw new Error(`Invalid option: ${key} = ${value}`);
    }
    job.outputs.forEach((path, i) => {
        const safe = path ? safeOutputPath(path) : '';
        set('ofile', i, safe ? `/out/${safe}` : '');
    });

    const input = inputs.length > 1 ? '*' : inputs[0].name;
    const status = module.ccall('app_convert', 'number', ['number', 'string'], [job.format, input]);

    const files = [];
    for (const f of listFiles(FS, '/out')) {
        const { contents, usedBytes } = FS.lookupPath(f.path).node; // the file itself, not a copy
        const data = contents.subarray(0, usedBytes);
        FS.unlink(f.path);
        files.push({ name: f.name, data });
    }
    return {
        status,
        start: module.ccall('app_time', 'string', ['number'], [0]),
        end: module.ccall('app_time', 'string', ['number'], [1]),
        message,
        files,
    };
}

if (typeof module !== 'undefined') {
    module.exports = { FORMATS, detectFormat, safeInputName, safeOutputPath, convertLog };
}
