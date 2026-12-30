/*
 * worker.js: one conversion, away from the page so that it stays responsive.
 * Also recognizes the format of files (detect) before a conversion.
 *
 * The page starts a new worker for every conversion and terminates it as soon
 * as the Zip file is handed over, which frees all of the memory it used.
 */
'use strict';

self.onmessage = async ({ data: { wasmBinary, jobs, detect } }) => {
    try {
        if (detect) {
            self.postMessage({ type: 'detected', formats: await detectContents(createRtkconv, wasmBinary, detect) });
            return;
        }
        const zipFiles = [];
        const results = [];
        for (let i = 0; i < jobs.length; i++) {
            const job = jobs[i];
            // createRtkconv is defined by rtkconv.js, convertLog by converter.js
            const result = await convertLog(createRtkconv, wasmBinary, job, ({ message, fraction }) => {
                self.postMessage({ type: 'progress', index: i, message, fraction: (i + fraction) / jobs.length });
            });
            zipFiles.push(...result.files);
            if (result.log) zipFiles.push(result.log);
            results.push({
                input: job.files.map((f) => f.name).join(', '),
                status: result.status,
                start: result.start,
                end: result.end,
                message: result.message,
                files: result.files.map((f) => ({ name: f.name, size: f.data.length })),
                log: result.log && { name: result.log.name, size: result.log.data.length },
            });
        }
        if (zipFiles.length) self.postMessage({ type: 'progress', message: 'Compressing', fraction: 0.99 });
        const zip = zipFiles.length ? await makeZip(zipFiles) : null;
        self.postMessage({ type: 'done', results, zip });
    } catch (error) {
        self.postMessage({ type: 'error', message: errorText(error) });
    }
};
