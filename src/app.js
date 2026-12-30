/*
 * app.js: the RTKCONV window as a web page. Replicates PyRTKLIB's
 * rtkconv_dialog.py and convopt_dialog.py; the conversion itself runs in
 * worker.js. Nothing is stored by the page: no cookies, no local storage.
 */
'use strict';

const $ = (id) => document.getElementById(id);

const MAXCODE = 70;
const RNXVER = ['2.10', '2.11', '2.12', '3.00', '3.01', '3.02', '3.03', '3.04', '3.05', '4.00', '4.01', '4.02'];
const SYSTEMS = [['GPS', 0x01], ['GLO', 0x04], ['GAL', 0x08], ['QZS', 0x10], ['SBAS', 0x02], ['BDS', 0x20], ['NavIC', 0x40]];
const OBSTYPES = [['C', 0x01], ['L', 0x02], ['D', 0x04], ['S', 0x08]];
const FREQS = [['L1', 0x01], ['L2', 0x02], ['L3', 0x04], ['L4', 0x08], ['L5', 0x10], ['L6', 0x20]];
const OUTPUTS = [
    ['RINEX OBS', '.obs'], ['RINEX NAV', '.nav'], ['GLO NAV', '.gnav'], ['SBAS NAV', '.hnav'], ['QZS NAV', '.qnav'],
    ['GAL NAV', '.lnav'], ['BDS NAV', '.cnav'], ['NavIC NAV', '.inav'], ['SBAS Log', '.sbs'],
];
const NOUTFILE = OUTPUTS.length;

/* RTKLIB signal codes in code index order (CODE_L1C = 1, ...), and the ones
 * RINEX 3 and 4 define for each system (ver3code and ver4code in convrnx.c) */
const CODES = ('1C 1P 1W 1Y 1M 1N 1S 1L 1E 1A 1B 1X 1Z 2C 2D 2S 2L 2X 2P 2W 2Y 2M 2N 5I 5Q 5X 7I 7Q 7X 6A 6B 6C 6X 6Z 6S ' +
    '6L 8I 8Q 8X 2I 2Q 6I 6Q 3I 3Q 3X 1I 1Q 5A 5B 5C 9A 9B 9C 9X 1D 5D 5P 5Z 6E 7D 7P 7Z 8D 8P 4A 4B 4X 6D 6P').split(' ');
const SIGNALS = [
    '1C 1P 1W 1Y 1M 1N 1S 1L 1X 2C 2D 2S 2L 2X 2P 2W 2Y 2M 2N 5I 5Q 5X',
    '1C 1P 2C 2P 6A 6B 6X 3I 3Q 3X 4A 4B 4X',
    '1C 1A 1B 1X 1Z 5I 5Q 5X 7I 7Q 7X 6A 6B 6C 6X 6Z 8I 8Q 8X',
    '1C 1S 1L 1E 1B 1X 1Z 2S 2L 2X 5I 5Q 5X 6X 6Z 6S 6L 5D 5P 5Z 6E',
    '1C 5I 5Q 5X',
    '1P 1N 1S 1L 1A 1X 1Z 2X 5X 7I 7Q 7X 6A 6X 6Z 8X 2I 2Q 6I 6Q 1D 5D 5P 7D 7P 7Z 8D 8P 6D 6P',
    '1P 1X 5X 5A 5B 5C 9A 9B 9C 9X 1D',
].map((s) => s.split(' '));

/* Same names and values as PyRTKLIB's rtkconv.json, so settings files work in both */
const DEFAULT_OPTIONS = {
    rnxver: 7, rnxcode: '0000', runby: '', marker: '', markerno: '', markertype: '', observer: '', agency: '',
    rec0: '', rec1: '', rec2: '', ant0: '', ant1: '', ant2: '', autopos: 0, apppos: [0, 0, 0], antdel: [0, 0, 0],
    comment0: '', comment1: '', rcvopt: '', navsys: 0x7f, obstype: 0x0f, freqtype: 0x3f, exsats: '', phshift: 0,
    halfcyc: 0, sortsats: 0, outiono: 0, outtime: 0, outleaps: 0, sepnav: 0, timetol: 0.005,
    codemask: SYSTEMS.map(() => '1'.repeat(MAXCODE)),
    tadj: 0, tadjint: 1, loglevel: 2, // only in the App
};
const TEXT_OPTIONS = ['rnxcode', 'runby', 'marker', 'markerno', 'markertype', 'observer', 'agency', 'rec0', 'rec1',
    'rec2', 'ant0', 'ant1', 'ant2', 'comment0', 'comment1', 'rcvopt', 'exsats'];
const FLAG_OPTIONS = ['autopos', 'phshift', 'halfcyc', 'sortsats', 'outiono', 'outtime', 'outleaps', 'sepnav', 'tadj'];
const LOG_LEVELS = [0, 2, 3];
const DATELESS = [0, 1, 11]; // RTCM 2, RTCM 3 and RT17: these need Approx. log start
const WINDOW_FLAGS = ['ts_ena', 'te_ena', 'tint_ena', 'tunit_ena', 'outdir_ena'];
const WINDOW_TEXTS = ['ts', 'te', 'tint', 'tunit', 'outdir'];

let options = structuredClone(DEFAULT_OPTIONS);
let files = []; // references to the user's files on disk; the page never reads them into memory
let worker = null;
let logStartSet = false; // the user has set Approx. log start for these files
const contents = new WeakMap(); // file -> format found from its contents, null if not recognized
let checking = null; // promise, while the contents of files are checked
let engine = null; // { script, wasm }, unpacked from the page on first use


// ===== Time =====

const LEAP_SECONDS = 18; // GPST - UTC since 2017

function gpstText(ms) {
    return new Date(ms + LEAP_SECONDS * 1000).toISOString().slice(0, 19).replace(/-/g, '/').replace('T', ' ');
}

/* 'y/m/d h:m:s' (or with - and T), as text for RTKLIB. null if invalid */
function parseTime(text) {
    const m = /^\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2})[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}(?:\.\d*)?))?\s*$/.exec(text);
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0));
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (y < 1980 || y > 2099 || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    if (h > 23 || mi > 59 || s >= 60) return null;
    return `${y}/${mo}/${d} ${h}:${mi}:${s}`;
}

function parseNumber(text) {
    const value = Number(text);
    return String(text).trim() !== '' && Number.isFinite(value) ? value : null;
}


// ===== Status =====

function setStatus(text, kind = '') {
    $('status').textContent = text;
    $('status').className = kind;
}

/* An input the user has to correct */
class InputError extends Error {
    constructor(message, element) {
        super(message);
        this.element = element;
    }
}

function showInputError(error) {
    if (error.element) {
        error.element.classList.add('invalid');
        error.element.addEventListener('input', () => error.element.classList.remove('invalid'), { once: true });
        error.element.focus();
    }
}

function formatSize(bytes) {
    if (bytes < 1000) return `${bytes} B`;
    if (bytes < 1e6) return `${(bytes / 1e3).toFixed(1)} kB`;
    if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
    return `${(bytes / 1e9).toFixed(2)} GB`;
}


// ===== Main window =====

const outEnable = [];
const outName = [];

function element(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
}

function checkbox(text, props = {}) {
    const input = element('input', { type: 'checkbox', ...props });
    return { input, label: element('label', { className: 'check' }, input, ` ${text}`) };
}

function buildWindow() {
    const format = $('format');
    format.append(new Option('Auto', 'auto'));
    for (const f of FORMATS) format.append(new Option(f.name, f.id));

    OUTPUTS.forEach(([name], i) => {
        const { input, label } = checkbox(name, { checked: i < 2, id: `out${i}_ena` });
        const text = element('input', { type: 'text', id: `out${i}`, spellcheck: false });
        text.setAttribute('aria-label', `${name} file name`);
        outEnable.push(input);
        outName.push(text);
        $('outputs').append(label, text);
    });
    const now = gpstText(Date.now());
    for (const id of ['ts', 'te', 'trtcm']) $(id).value = now;
}

/* RINEX 2 has one navigation file per system; RINEX 3 and 4 only with Separated Nav */
const separateNav = () => Number(RNXVER[options.rnxver]) < 3 || Boolean(options.sepnav);
const isSeparate = () => files.length > 1 && document.querySelector('input[name=multi]:checked').value === 'separate';

/* Format of a file with Format on Auto: from its contents, or else its name. null if unknown */
const autoFormat = (file) => contents.get(file) ?? detectFormat(file.name);
const formatName = (id) => FORMATS.find((f) => f.id === id).name;
const selectedFormat = (file) => ($('format').value === 'auto' ? autoFormat(file) : Number($('format').value));

/* Logs that don't hold the full date need the log start: point it out until the user sets it */
function updateLogStart() {
    const format = $('format').value === 'auto'
        ? (isSeparate() ? files : files.slice(0, 1)).map(autoFormat).find((f) => DATELESS.includes(f))
        : [Number($('format').value)].find((f) => DATELESS.includes(f));
    const needed = format !== undefined && !logStartSet;
    $('trtcm-label').classList.toggle('attention', needed);
    $('trtcm-hint').classList.toggle('attention', needed);
    $('trtcm-hint').textContent = needed
        ? `${formatName(format)} logs don't hold the full date. Set the log start to within a few days, or the RINEX files can have the wrong date.`
        : "RTCM and RT17 logs don't hold the full date, so set the log start to within a few days for those. Other formats don't use it.";
}

function updateWidgets() {
    const busy = worker !== null;
    for (const id of ['ts', 'te', 'tint', 'outdir']) $(id).disabled = !$(`${id}_ena`).checked;
    $('tunit').disabled = !($('tunit_ena').checked && $('ts_ena').checked && $('te_ena').checked);
    $('unit-hint').hidden = !$('tunit_ena').checked;
    $('multi').hidden = files.length < 2;
    $('filedate').disabled = !files.length;
    $('convert').disabled = busy;
    $('options').disabled = busy;
    $('abort').disabled = !busy;

    const sepNav = separateNav();
    outName.forEach((text, i) => {
        const unused = i >= 2 && i < 8 && !sepNav;
        outEnable[i].disabled = unused;
        outEnable[i].parentElement.classList.toggle('off', unused);
        text.disabled = !outEnable[i].checked || unused || isSeparate();
    });
    $('out-hint').textContent = sepNav
        ? 'Each system has its own navigation file: tick the ones you need. RINEX NAV holds GPS.'
        : 'RINEX NAV holds all systems. The separate navigation files are for RINEX 2, or Separated Nav in Options.';

    const auto = $('format').options[0];
    const detected = files.length ? autoFormat(files[0]) : null;
    auto.textContent = detected === null ? 'Auto' : `Auto (${formatName(detected)})`;
    updateLogStart();
}

/* File name without its extension. % would be read as a time keyword */
function stem(name) {
    const base = name.replace(/%/g, '_');
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(0, dot) : base;
}

/* Output names from the input name (as RTKCONV SetOutFiles) */
function setOutputNames() {
    const base = !files.length ? '' : isSeparate() ? '<file name>' : stem(files[0].name);
    outName.forEach((text, i) => { text.value = base && base + OUTPUTS[i][1]; });
}

function setFiles(list) {
    if (worker) return;
    files = [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    $('file-list').hidden = !files.length;
    $('file-list').replaceChildren(...files.map((file) => {
        const remove = element('button', { type: 'button', className: 'small', textContent: 'Remove' });
        remove.setAttribute('aria-label', `Remove ${file.name}`);
        remove.addEventListener('click', () => setFiles(files.filter((f) => f !== file)));
        return element('li', {},
            element('span', { className: 'name', textContent: file.name }),
            element('span', { className: 'size', textContent: formatSize(file.size) }), remove);
    }));
    $('results').replaceChildren();
    logStartSet = false;
    setOutputNames();
    updateWidgets();
    setStatus(files.length ? 'Press Convert.' : 'Choose a file and press Convert.');
    checkContents();
}

/* Recognize the formats of the files. Contents come before the name: .bin, for example, can be any receiver */
function checkContents() {
    const current = files;
    const unknown = files.filter((file) => !contents.has(file));
    if (!unknown.length) return;
    setStatus('Checking the format');
    const check = detectInWorker(unknown).then((formats) => {
        unknown.forEach((file, i) => contents.set(file, formats[i]));
        if (files !== current || worker) return;
        updateWidgets();
        const auto = $('format').value === 'auto';
        const failed = unknown.find((file) => autoFormat(file) === null);
        const renamed = unknown.find((file) => ![null, autoFormat(file)].includes(detectFormat(file.name)));
        if (auto && failed) setStatus(formatError(failed), 'bad');
        else if (auto && renamed) setStatus(`${renamed.name} holds ${formatName(autoFormat(renamed))} data, not ${formatName(detectFormat(renamed.name))} as its name suggests. Press Convert.`);
        else setStatus('Press Convert.');
    }).finally(() => { if (checking === check) checking = null; });
    checking = check;
}

const formatError = (file) => `The format of ${file.name} can't be recognized from its contents or its name. Select it under Format.`;

async function detectInWorker(list) {
    const { current, wasm } = await startWorker();
    return new Promise((resolve) => {
        const done = (formats) => { current.terminate(); resolve(formats); };
        current.onmessage = ({ data }) => done(data.type === 'detected' ? data.formats : list.map(() => null));
        current.onerror = (event) => { event.preventDefault(); done(list.map(() => null)); };
        current.postMessage({ wasmBinary: wasm, detect: list });
    });
}


// ===== Conversion =====

/* Window and options settings as app_set() calls (rtkconv_dialog.py _build_rnxopt) */
function buildOptions() {
    const o = options;
    const list = [];
    const time = (key, id, name) => {
        const value = parseTime($(id).value);
        if (value === null) throw new InputError(`Invalid ${name}. Use yyyy/mm/dd hh:mm:ss.`, $(id));
        list.push([key, 0, value]);
        return value;
    };
    const number = (id, name) => {
        const value = parseNumber($(id).value);
        if (value === null || value <= 0) throw new InputError(`${name} must be a number above 0.`, $(id));
        return value;
    };
    const ts = $('ts_ena').checked && time('ts', 'ts', 'start time');
    const te = $('te_ena').checked && time('te', 'te', 'end time');
    if (ts && te && new Date(`${ts} UTC`) >= new Date(`${te} UTC`)) {
        throw new InputError('The end time must be after the start time.', $('te'));
    }
    if ($('tint_ena').checked) list.push(['tint', 0, number('tint', 'Interval')]);
    if ($('tunit_ena').checked && ts && te) list.push(['tunit', 0, number('tunit', 'Unit') * 3600]);
    time('trtcm', 'trtcm', 'approx. log start');

    list.push(['rnxver', 0, Math.round(Number(RNXVER[o.rnxver]) * 100)], ['ttol', 0, o.timetol]);
    list.push(['staid', 0, o.rnxcode], ['name', 0, o.observer], ['name', 1, o.agency]);
    for (const key of ['runby', 'marker', 'markerno', 'markertype', 'exsats']) list.push([key, 0, o[key]]);
    for (const key of ['navsys', 'obstype', 'freqtype', 'autopos', 'phshift', 'halfcyc', 'sortsats', 'outiono',
        'outtime', 'outleaps']) list.push([key, 0, Number(o[key])]);
    // Time Adjust replaces any -TADJ typed in Receiver Options
    list.push(['rcvopt', 0, o.tadj ? `-TADJ=${o.tadjint} ${o.rcvopt.replace(/-TADJ=\S*\s*/g, '')}`.trim() : o.rcvopt]);
    list.push(['sep_nav', 0, Number(o.sepnav)]);
    for (let i = 0; i < 3; i++) {
        list.push(['rec', i, o[`rec${i}`]], ['ant', i, o[`ant${i}`]], ['antdel', i, o.antdel[i]]);
        if (o.autopos) list.push(['apppos', i, o.apppos[i]]);
    }
    list.push(['comment', 0, o.comment0], ['comment', 0, o.comment1]);
    o.codemask.forEach((mask, i) => list.push(['mask', i, mask]));
    return list;
}

function buildJobs() {
    if (!files.length) throw new InputError('Choose a file first.', $('files'));
    const opts = buildOptions();
    const selected = outEnable.map((box) => box.checked && !box.disabled);
    if (!selected.some(Boolean)) throw new InputError('No output file selected.', outEnable[0]);

    const formatOf = (file) => {
        const format = selectedFormat(file);
        if (format === null) throw new InputError(formatError(file), $('format'));
        return format;
    };
    const folder = $('outdir_ena').checked && $('outdir').value.trim() ? `${$('outdir').value.trim()}/` : '';
    const input = (file) => ({ name: file.name, data: file });
    const log = (list, format, base) => (options.loglevel ? {
        name: `${base}.log`, level: options.loglevel, header: logHeader(list, format, opts),
    } : null);

    if (!isSeparate()) {
        const outputs = outName.map((text, i) => (selected[i] && text.value.trim() ? folder + text.value.trim() : ''));
        if (!outputs.some(Boolean)) throw new InputError('Enter an output file name.', outName[0]);
        const paths = outputs.filter(Boolean).map((p) => safeOutputPath(p).toLowerCase());
        if (new Set(paths).size !== paths.length) throw new InputError('Two output files have the same name.', outName[0]);
        const format = formatOf(files[0]);
        let base = stem(files[0].name);
        while (paths.includes(`${base}.log`.toLowerCase())) base += '_log';
        return [{ files: files.map(input), format, options: opts, outputs, log: log(files, format, base) }];
    }
    const used = new Set();
    return files.map((file) => {
        let base = stem(file.name);
        if (used.has(base.toLowerCase())) base = file.name.replace(/%/g, '_');
        for (let i = 2; used.has(base.toLowerCase()); i++) base = `${stem(file.name)}_${i}`;
        used.add(base.toLowerCase());
        const format = formatOf(file);
        return {
            files: [input(file)], format, options: opts, log: log([file], format, base),
            outputs: OUTPUTS.map(([, ext], i) => (selected[i] ? folder + base + ext : '')),
        };
    });
}

/* First lines of the log file: what is converted, and the options that differ from the defaults */
function logHeader(list, format, opts) {
    const how = $('format').value !== 'auto' ? 'selected' : (contents.get(list[0]) ?? null) !== null ? 'from the contents' : 'from the file name';
    const changed = Object.keys(DEFAULT_OPTIONS)
        .filter((key) => JSON.stringify(options[key]) !== JSON.stringify(DEFAULT_OPTIONS[key]))
        .map((key) => `  ${key} = ${JSON.stringify(options[key])}`);
    const used = opts.filter(([key]) => ['ts', 'te', 'tint', 'tunit', 'trtcm'].includes(key)
        && (key !== 'trtcm' || DATELESS.includes(format)));
    const names = { ts: 'Start', te: 'End', tint: 'Interval (s)', tunit: 'Unit (s)', trtcm: 'Approx. log start' };
    return [
        `SparkFun RTKCONV App ${$('version').textContent}, RTKLIB 2.5.1`,
        `Browser:    ${navigator.userAgent}`,
        `Run at:     ${gpstText(Date.now())} GPST`,
        ...list.map((file) => `Input:      ${file.name} (${file.size} bytes)`),
        `Format:     ${formatName(format)} (${how})`,
        ...used.map(([key, , value]) => `${names[key]}: ${value}`),
        changed.length ? 'Options that are not at their defaults:' : 'Options:    defaults',
        ...changed, '',
    ];
}

/* The engine is stored in the page as gzip (see scripts/build.mjs) */
async function unpack(id) {
    const binary = atob($(id).textContent.trim());
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
}

async function loadEngine() {
    engine ??= {
        script: await (await unpack('engine-script')).blob(),
        wasm: await (await unpack('engine-wasm')).arrayBuffer(),
    };
    return engine;
}

async function startWorker() {
    const { script, wasm } = await loadEngine();
    const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
    const current = new Worker(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000); // the worker has loaded by then
    return { current, wasm };
}

function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = element('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // the browser has saved it by then
}

function finish() {
    worker?.terminate(); // frees everything the conversion held in memory
    worker = null;
    $('progress').hidden = true;
    updateWidgets();
}

function showResults(results, zip) {
    const made = results.flatMap((r) => r.files);
    if (zip) {
        const name = `${files.length ? stem(files[0].name) : 'RTKCONV'}_RINEX.zip`;
        download(zip, name);
        const dates = results.length === 1 && results[0].start && $('tunit').disabled ? `${results[0].start} - ${results[0].end}. ` : '';
        const failed = results.filter((r) => !r.files.length).length;
        setStatus(`Done. ${dates}${name} (${formatSize(zip.size)}) is in your downloads.` +
            (failed ? ` ${failed} of ${results.length} files gave no output.` : ''), failed ? 'bad' : 'good');
    }
    if (!made.length) {
        const reason = results.find((r) => r.status === 0 && r.message)?.message;
        setStatus((reason ? `Conversion failed: ${reason}`
            : 'No observations or navigation data were found. Check the format and the time window.') +
            (zip ? ' The Zip file in your downloads only holds the log file, which can help to find the cause.' : ''), 'bad');
    }
    made.push(...results.map((r) => r.log).filter(Boolean));
    const items = made.map((f) => `${f.name} (${formatSize(f.size)})`);
    if (results.length > 1) items.push(...results.filter((r) => !r.files.length).map((r) => `${r.input}: no output`));
    $('results').replaceChildren(...items.map((text) => element('li', { textContent: text })));
}

async function convert() {
    if (worker) return;
    $('results').replaceChildren();
    document.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
    while (checking) await checking;
    if (worker) return;
    let jobs;
    try {
        jobs = buildJobs();
    } catch (error) {
        if (!(error instanceof InputError)) throw error;
        setStatus(error.message, 'bad');
        showInputError(error);
        return;
    }
    const { current, wasm } = await startWorker();
    if (worker) {
        current.terminate();
        return;
    }
    worker = current;
    setStatus('Starting');
    $('progress').value = 0;
    $('progress').hidden = false;
    updateWidgets();

    current.onmessage = ({ data }) => {
        if (worker !== current) return; // aborted
        if (data.type === 'progress') {
            $('progress').value = data.fraction;
            const which = jobs.length > 1 && data.index !== undefined ? `File ${data.index + 1} of ${jobs.length}: ` : '';
            setStatus(which + data.message);
            return;
        }
        finish();
        if (data.type === 'done') showResults(data.results, data.zip);
        else setStatus(`Conversion failed: ${data.message}`, 'bad');
    };
    current.onerror = (event) => {
        event.preventDefault();
        if (worker !== current) return;
        finish();
        setStatus('Conversion failed: the converter stopped unexpectedly.', 'bad');
    };
    current.postMessage({ wasmBinary: wasm, jobs });
}

function abort() {
    if (!worker) return;
    finish();
    setStatus('Conversion aborted. No output was kept.', 'bad');
}


// ===== Options dialog =====

const bitBoxes = {};
const maskBoxes = [];

function buildDialog() {
    RNXVER.forEach((version, i) => $('o_rnxver').append(new Option(version, i)));
    for (const [id, key, list] of [['systems', 'navsys', SYSTEMS], ['obstypes', 'obstype', OBSTYPES], ['freqs', 'freqtype', FREQS]]) {
        bitBoxes[key] = list.map(([name, bit]) => {
            const { input, label } = checkbox(name);
            $(id).append(label);
            return { input, bit };
        });
    }
    SYSTEMS.forEach(([name], i) => {
        const codes = element('div', { className: 'codes' });
        const all = checkbox(name);
        const boxes = SIGNALS[i].map((code) => {
            const { input, label } = checkbox(code);
            input.setAttribute('aria-label', `${name} ${code}`);
            codes.append(label);
            return { input, index: CODES.indexOf(code) };
        });
        const update = () => {
            const on = boxes.filter((b) => b.input.checked).length;
            all.input.checked = on === boxes.length;
            all.input.indeterminate = on > 0 && on < boxes.length;
        };
        codes.addEventListener('change', update);
        all.input.addEventListener('change', () => boxes.forEach((b) => { b.input.checked = all.input.checked; }));
        maskBoxes.push({ boxes, update });
        $('mask').append(element('div', { className: 'mask-system' }, all.label, codes));
    });
}

function showOptions(o) {
    $('o_rnxver').value = o.rnxver;
    $('o_timetol').value = o.timetol;
    for (const key of TEXT_OPTIONS) $(`o_${key}`).value = o[key];
    for (const key of FLAG_OPTIONS) $(`o_${key}`).checked = Boolean(Number(o[key]));
    for (let i = 0; i < 3; i++) {
        $(`o_apppos${i}`).value = o.apppos[i].toFixed(4);
        $(`o_antdel${i}`).value = o.antdel[i].toFixed(4);
    }
    for (const key in bitBoxes) for (const { input, bit } of bitBoxes[key]) input.checked = Boolean(o[key] & bit);
    maskBoxes.forEach(({ boxes, update }, i) => {
        for (const { input, index } of boxes) input.checked = o.codemask[i][index] === '1';
        update();
    });
    document.querySelector(`input[name=tadjint][value="${o.tadjint}"]`).checked = true;
    $('o_loglevel').value = o.loglevel;
    $('opterror').textContent = '';
    updateOptionInputs();
}

function updateOptionInputs() {
    for (let i = 0; i < 3; i++) $(`o_apppos${i}`).disabled = !$('o_autopos').checked;
    for (const radio of document.querySelectorAll('input[name=tadjint]')) radio.disabled = !$('o_tadj').checked;
}

function readOptions() {
    const number = (id, name) => {
        const value = parseNumber($(id).value);
        if (value === null) throw new InputError(`${name} must be a number.`, $(id));
        return value;
    };
    const o = structuredClone(options);
    o.rnxver = Number($('o_rnxver').value);
    o.timetol = number('o_timetol', 'Time Tol');
    for (const key of TEXT_OPTIONS) o[key] = $(`o_${key}`).value.trim();
    for (const key of FLAG_OPTIONS) o[key] = Number($(`o_${key}`).checked);
    o.tadjint = Number(document.querySelector('input[name=tadjint]:checked').value);
    o.loglevel = Number($('o_loglevel').value);
    o.apppos = [0, 1, 2].map((i) => number(`o_apppos${i}`, 'Approx Pos XYZ'));
    o.antdel = [0, 1, 2].map((i) => number(`o_antdel${i}`, 'Ant Delta'));
    for (const key in bitBoxes) o[key] = bitBoxes[key].reduce((sum, { input, bit }) => sum + (input.checked ? bit : 0), 0);
    o.codemask = maskBoxes.map(({ boxes }, i) => {
        const mask = [...options.codemask[i]];
        for (const { input, index } of boxes) mask[index] = input.checked ? '1' : '0';
        return mask.join('');
    });
    return o;
}

/* Check values from a settings file: anything that isn't valid keeps its default */
function cleanOptions(saved) {
    const o = structuredClone(DEFAULT_OPTIONS);
    if (!saved || typeof saved !== 'object') return o;
    for (const key of TEXT_OPTIONS) if (typeof saved[key] === 'string') o[key] = saved[key];
    for (const key of FLAG_OPTIONS) if (key in saved) o[key] = Number(Boolean(Number(saved[key])));
    for (const key of ['navsys', 'obstype', 'freqtype']) if (Number.isInteger(saved[key])) o[key] = saved[key] & DEFAULT_OPTIONS[key];
    if (saved.rnxver in RNXVER) o.rnxver = Number(saved.rnxver);
    if ([1, 0.1].includes(saved.tadjint)) o.tadjint = saved.tadjint;
    if (LOG_LEVELS.includes(saved.loglevel)) o.loglevel = saved.loglevel;
    if (parseNumber(saved.timetol) !== null) o.timetol = Number(saved.timetol);
    for (const key of ['apppos', 'antdel']) {
        if (Array.isArray(saved[key]) && saved[key].length === 3 && saved[key].every((v) => parseNumber(v) !== null)) o[key] = saved[key].map(Number);
    }
    if (Array.isArray(saved.codemask)) {
        saved.codemask.slice(0, SYSTEMS.length).forEach((mask, i) => { if (/^[01]{70}$/.test(mask)) o.codemask[i] = mask; });
    }
    return o;
}

function optionsOrError() {
    try {
        $('opterror').textContent = '';
        return readOptions();
    } catch (error) {
        if (!(error instanceof InputError)) throw error;
        $('opterror').textContent = error.message;
        showInputError(error);
        return null;
    }
}

function saveSettings() {
    const o = optionsOrError();
    if (!o) return;
    const settings = { options: o, out_ena: outEnable.map((box) => Number(box.checked)), format: $('format').value };
    for (const id of WINDOW_FLAGS) settings[id] = Number($(id).checked);
    for (const id of WINDOW_TEXTS) settings[id] = $(id).value;
    download(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }), 'rtkconv.json');
}

async function loadSettings(file) {
    let settings;
    try {
        settings = JSON.parse(await file.text());
        if (!settings || typeof settings !== 'object' || !settings.options) throw new Error();
    } catch {
        $('opterror').textContent = `${file.name} is not an RTKCONV settings file.`;
        return;
    }
    showOptions(cleanOptions(settings.options));
    for (const id of WINDOW_FLAGS) if (id in settings) $(id).checked = Boolean(Number(settings[id]));
    for (const id of WINDOW_TEXTS) if (typeof settings[id] === 'string') $(id).value = settings[id];
    if (/^([a-z]+:)?[\\/]/i.test($('outdir').value)) { // a folder on a computer, from the Python version
        $('outdir').value = '';
        $('outdir_ena').checked = false;
    }
    if (Array.isArray(settings.out_ena)) settings.out_ena.slice(0, NOUTFILE).forEach((v, i) => { outEnable[i].checked = Boolean(v); });
    const format = [...$('format').options].find((f) => f.value === settings.format || f.text === settings.format);
    if (format) $('format').value = format.value;
    updateWidgets();
}


// ===== Events =====

buildWindow();
buildDialog();
updateWidgets();

if (typeof WebAssembly === 'undefined' || typeof DecompressionStream === 'undefined') {
    setStatus('This browser is too old for the App. Use a current version of Chrome, Edge, Firefox or Safari.', 'bad');
    $('convert').disabled = true;
}

$('form').addEventListener('submit', (event) => { event.preventDefault(); convert(); });
$('form').addEventListener('change', (event) => {
    if (event.target.name === 'multi') setOutputNames();
    if (event.target.id === 'format' && files.length && !worker && !checking) setStatus('Press Convert.');
    updateWidgets();
});
$('abort').addEventListener('click', abort);
const setLogStart = (ms) => {
    $('trtcm').value = gpstText(ms);
    logStartSet = true;
    updateLogStart();
};
$('now').addEventListener('click', () => setLogStart(Date.now()));
$('filedate').addEventListener('click', () => setLogStart(files[0].lastModified));
$('trtcm').addEventListener('input', () => { logStartSet = true; updateLogStart(); });
$('files').addEventListener('change', (event) => {
    if (event.target.files.length) setFiles(event.target.files);
    event.target.value = '';
});

const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const ok = !worker && !$('dialog').open;
    event.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    document.body.classList.toggle('dragging', ok);
});
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    document.body.classList.remove('dragging');
    if ($('dialog').open) return;
    // Folders can't be read as files
    const dropped = [...event.dataTransfer.items].filter((item) => item.kind === 'file' && !item.webkitGetAsEntry?.()?.isDirectory)
        .map((item) => item.getAsFile()).filter(Boolean);
    if (dropped.length) setFiles(dropped);
    else setStatus('Drop files, not a folder.', 'bad');
});

$('options').addEventListener('click', () => { showOptions(options); $('dialog').showModal(); });
$('cancel').addEventListener('click', () => $('dialog').close());
$('optform').addEventListener('submit', (event) => {
    event.preventDefault();
    const o = optionsOrError();
    if (!o) return;
    options = o;
    $('dialog').close();
    updateWidgets();
    setStatus('Options updated.', 'good');
});
$('o_autopos').addEventListener('change', updateOptionInputs);
$('o_tadj').addEventListener('change', updateOptionInputs);
$('defaults').addEventListener('click', () => showOptions(DEFAULT_OPTIONS));
$('save').addEventListener('click', saveSettings);
$('load').addEventListener('click', () => $('settingsfile').click());
$('settingsfile').addEventListener('change', (event) => {
    if (event.target.files.length) loadSettings(event.target.files[0]);
    event.target.value = '';
});
