// A plain tar file, so that any tar program can open a decrypted backup. The names in it are ours, never a user's.
const BLOCK = 512;
const padding = size => (BLOCK - size % BLOCK) % BLOCK;

function header(name, size) {
    const block = Buffer.alloc(BLOCK);
    const octal = (value, at, length) => block.write(value.toString(8).padStart(length - 1, "0") + "\0", at);
    if (Buffer.byteLength(name) > 99 || size >= 8 ** 11) throw new RangeError("Does not fit in a tar file");
    block.write(name, 0);
    octal(0o600, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(size, 124, 12);
    octal(0, 136, 12);
    block.write("        0", 148);
    block.write("ustar\x0000", 257);
    octal(block.reduce((sum, byte) => sum + byte, 0), 148, 7);
    return block;
}

export function pack(entries) {
    const parts = Object.entries(entries).flatMap(([name, data]) => [header(name, data.length), data, Buffer.alloc(padding(data.length))]);
    return Buffer.concat([...parts, Buffer.alloc(2 * BLOCK)]);
}

export function unpack(tar) {
    const entries = {};
    for (let at = 0; tar[at]; ) {
        const text = (from, length) => tar.toString("utf8", at + from, at + from + length).split("\0")[0];
        const name = text(0, 100), size = parseInt(text(124, 12), 8), start = at + BLOCK;
        entries[name] = tar.subarray(start, start + size);
        at = start + size + padding(size);
    }
    return entries;
}
