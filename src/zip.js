/*
 * zip.js: a small Zip writer built on the browser's own compressor
 * (CompressionStream), so that no third-party code touches the user's data.
 */
'use strict';

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
});

function crc32(data) {
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

/* files: [{ name, data: Uint8Array }]. Each file's data is released once it is compressed */
async function makeZip(files, now = new Date()) {
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [];
    const directory = [];
    let offset = 0;

    for (const file of files) {
        const name = new TextEncoder().encode(file.name);
        const size = file.data.length;
        const crc = crc32(file.data);
        const stream = new Blob([file.data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        file.data = null;
        const packed = await new Response(stream).blob();

        // Fields shared by the local header and the central directory entry
        const common = new DataView(new ArrayBuffer(26));
        common.setUint16(0, 20, true); // version needed: 2.0
        common.setUint16(2, 0x0800, true); // UTF-8 names
        common.setUint16(4, 8, true); // deflate
        common.setUint16(6, time, true);
        common.setUint16(8, date, true);
        common.setUint32(10, crc, true);
        common.setUint32(14, packed.size, true);
        common.setUint32(18, size, true);
        common.setUint16(22, name.length, true);

        parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common.buffer, name, packed);
        const tail = new DataView(new ArrayBuffer(14));
        tail.setUint32(10, offset, true);
        directory.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common.buffer, tail.buffer, name);
        offset += 30 + name.length + packed.size;
        if (offset > 0xffffffff) throw new Error('The output is larger than the 4 GB limit of a Zip file. Convert a shorter time window.');
    }
    const central = new Blob(directory);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, central.size, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, central, end.buffer], { type: 'application/zip' });
}

if (typeof module !== 'undefined') module.exports = { crc32, makeZip };
