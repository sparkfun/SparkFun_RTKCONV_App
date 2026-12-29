/*
 * worker.js: one conversion, away from the page so that it stays responsive.
 *
 * The page starts a new worker for every conversion and terminates it as soon
 * as the Zip file is handed over, which frees all of the memory it used.
 */
'use strict';

self.onmessage = async ({ data: { wasmBinary, jobs } }) => {
    try {
        const zipFiles = [];
        const results = [];
        for (let i = 0; i < jobs.length; i++) {
            const job = jobs[i];
            // createRtkconv is defined by rtkconv.js, convertLog by converter.js
            const result = await convertLog(createRtkconv, wasmBinary, job, ({ message, fraction }) => {
                self.postMessage({ type: 'progress', index: i, message, fraction: (i + fraction) / jobs.length });
            });
            zipFiles.push(...result.files);
            results.push({
                input: job.files.map((f) => f.name).join(', '),
                status: result.status,
                start: result.start,
                end: result.end,
                message: result.message,
                files: result.files.map((f) => ({ name: f.name, size: f.data.length })),
            });
        }
        if (zipFiles.length) self.postMessage({ type: 'progress', message: 'Compressing', fraction: 0.99 });
        const zip = zipFiles.length ? await makeZip(zipFiles) : null;
        self.postMessage({ type: 'done', results, zip });
    } catch (error) {
        const memory = error instanceof RangeError || /memory|allocat/i.test(String(error));
        self.postMessage({
            type: 'error',
            message: memory
                ? 'The browser ran out of memory. Convert a shorter time window.'
                : String((error && error.message) || error),
        });
    }
};
