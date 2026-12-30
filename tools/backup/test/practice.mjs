// Sets up a home with throwaway keys and one backup of made-up data, for a practice of the way to the cloud and back.
//   node test/practice.mjs <new home> <new folder for the second copy>
// Its recovery code is thrown away at once, so nobody can open that backup. Comparing it does not need the code.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { pack } from "../lib/archive.js";
import { encrypt, newCode, signature } from "../lib/crypt.js";
import { copyTo, setup } from "../lib/jobs.js";
import { addKit, nameAt, save } from "../lib/store.js";
import { sha256 } from "../lib/util.js";

const [home, second] = process.argv.slice(2).map(path => resolve(path));
for (const folder of [home, second]) mkdirSync(folder); // Fails if it exists, so that this never touches real backups.
const source = "a".repeat(20), main = join(home, "backups"), id = nameAt(new Date());
await setup(home, source, newCode());
writeFileSync(join(home, "config.json"), JSON.stringify({ source, copies: [second], cloud: second }));
const sealed = await encrypt(pack({ "MADE UP.txt": Buffer.from("Nothing here is real.\n"), "files/000001": randomBytes(3_000_000) }), join(home, "public-key.asc"));
const manifest = Buffer.from(JSON.stringify({ id, source, differences: 0, unreadable: 0, size: sealed.length, sha256: sha256(sealed) }));
const publicKey = readFileSync(join(home, "signing-public-key.pem"));
addKit(home, main);
save(main, id, { "backup.tar.gpg": sealed, "manifest.json": manifest, "manifest.sig": signature(manifest, readFileSync(join(home, "signing-key.pem"))) }, publicKey);
copyTo(home, main, second, publicKey, id);
console.log(`Made-up backup ${id}: ${Math.ceil(sealed.length / 1e6)} MB, SHA-256 ${sha256(sealed)}`);
