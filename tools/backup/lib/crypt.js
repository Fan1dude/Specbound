import { createHmac, generateKeyPairSync, hkdfSync, randomBytes, sign, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hide, Problem, run } from "./util.js";

// The GnuPG that comes with Git for Windows, or the system's.
const GIT = "C:\\Program Files\\Git\\usr\\bin\\";
const bundled = process.platform === "win32" && existsSync(`${GIT}gpg.exe`);
const program = name => bundled ? `${GIT}${name}.exe` : name;
const path = file => bundled ? file.replace(/^([a-z]):/i, (_, drive) => `/${drive.toLowerCase()}`).replaceAll("\\", "/") : file;

// Works in a new, empty key store that is deleted afterwards. A private key in it stays protected by the recovery code.
async function withGpg(work) {
    const home = mkdtempSync(join(tmpdir(), "sb-"));
    const env = { LC_ALL: "C.UTF-8" }; // Without it, a folder with an umlaut in its name is not found.
    // A gigabyte can take a slow computer minutes.
    const gpg = (step, args, input) => run(step, program("gpg"), ["--homedir", path(home), "--no-options", "--batch", "--no-tty", "--quiet", "--pinentry-mode", "loopback", ...args], { input, env, explain: true, timeout: 900_000 });
    try {
        return await work(gpg, home);
    } finally {
        await run("Closing GnuPG", program("gpgconf"), ["--homedir", path(home), "--kill", "all"], { env }).catch(() => {});
        rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}

// The private key can only be used with the recovery code, which is 160 random bits. So it can be kept next to the
// backups, and the code is the one thing that must be kept apart from them.
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const newCode = () => hide([...randomBytes(32)].map(byte => LETTERS[byte % 32]).join("").match(/.{4}/g).join("-"));
export function readCode(typed) {
    const code = typed.toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");
    if (code.length !== 32 || [...code].some(letter => !LETTERS.includes(letter))) throw new Problem("That is not a recovery code: it has eight groups of four letters and digits.");
    return hide(code.match(/.{4}/g).join("-"));
}

export const newKeys = code => withGpg(async gpg => {
    await gpg("New encryption key", ["--passphrase-fd", "0", "--quick-generate-key", "Specbound backups", "default", "default", "never"], code);
    const publicKey = await gpg("Export of the public key", ["--armor", "--export"]);
    const privateKey = await gpg("Export of the private key", ["--armor", "--passphrase-fd", "0", "--export-secret-keys"], code);
    const signing = generateKeyPairSync("ed25519"), signingPublicKey = signing.publicKey.export({ type: "spki", format: "pem" });
    return {
        "public-key.asc": publicKey,
        "private-key.asc": privateKey,
        "signing-key.pem": signing.privateKey.export({ type: "pkcs8", format: "pem" }),
        "signing-public-key.pem": signingPublicKey,
        "signing-public-key.mac": seal(signingPublicKey, code)
    };
});

// Proves that the key which checks the signatures was made together with this recovery code. Otherwise someone who can
// write to a folder of backups could replace a backup and the key in one go.
const seal = (publicKey, code) => `${createHmac("sha256", Buffer.from(hkdfSync("sha256", code, "", "Specbound signing key", 32))).update(publicKey).digest("hex")}\n`;
export function trustedKey(folder, code) {
    const publicKey = readFileSync(join(folder, "signing-public-key.pem"));
    if (readFileSync(join(folder, "signing-public-key.mac"), "utf8").trim() !== seal(publicKey, code).trim()) throw new Problem(`The recovery code does not belong to the keys in ${folder}, or one of them was changed.`);
    return publicKey;
}

// To the public key only: whoever holds everything on this computer still cannot open it. The older OpenPGP format is
// chosen because every OpenPGP program can read it.
export const encrypt = (data, publicKeyFile) => withGpg(gpg => gpg("Encryption",
    ["--rfc4880", "--cipher-algo", "AES256", "--trust-model", "always", "--recipient-file", path(publicKeyFile), "--encrypt"], data));

export const decrypt = (sealed, privateKeyFile, code) => withGpg(async (gpg, home) => {
    await gpg("Opening the private key", ["--passphrase-fd", "0", "--import", path(privateKeyFile)], code);
    const file = join(home, "backup.gpg");
    writeFileSync(file, sealed);
    try {
        return await gpg("Decryption", ["--passphrase-fd", "0", "--decrypt", path(file)], code);
    } catch (error) {
        // That library reads past the end of a key, and sometimes takes the right code for a wrong one.
        if (!/libgcrypt 1\.12\.0\b/.test(await gpg("GnuPG", ["--version"]))) throw error;
        throw new Problem(`${error.message}. The recovery code may still be right: this GnuPG has a known fault (libgcrypt 1.12.0). Use another version, such as the one in Git for Windows`);
    }
});

export const signature = (data, privateKey) => sign(null, data, privateKey);
export const isSigned = (data, given, publicKey) => verify(null, data, publicKey, given);
