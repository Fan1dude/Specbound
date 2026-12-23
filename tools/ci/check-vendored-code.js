// The site ships its own copy of the Supabase client (js/vendor/supabase-js.js)
// instead of loading it from a CDN. This proves that the copy is exactly the
// browser build on npm, in the version package.json here names. Needs `npm ci`
// in this folder first, and the network.
//
// `--write` makes the copy again after the version was changed; see
// docs/OPERATIONS.md §6.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const COPY = join(SCRIPT_DIR, "..", "..", "js", "vendor", "supabase-js.js");
const MODULES = join(SCRIPT_DIR, "node_modules");
const PACKAGE = join(MODULES, "@supabase", "supabase-js");

const read = (...path) => readFileSync(join(...path), "utf8").replaceAll("\r\n", "\n").trim();
const { version } = JSON.parse(read(PACKAGE, "package.json"));

// `npm ci` proves that what it installed has the checksum in package-lock.json.
// This proves that npm itself lists that checksum for this version. Otherwise a
// change to two lines that nobody reads could bring in somebody else's code.
const { integrity } = JSON.parse(read(SCRIPT_DIR, "package-lock.json")).packages["node_modules/@supabase/supabase-js"];
const { dist } = await (await fetch(`https://registry.npmjs.org/@supabase/supabase-js/${version}`)).json();

if (!integrity || dist?.integrity !== integrity) {
    console.error(`✗ package-lock.json has another checksum for @supabase/supabase-js ${version} than npm.`);
    process.exit(1);
}

const copyright = (...path) => read(MODULES, ...path).match(/^Copyright .+$/m)[0];

// The build is a plain script that leaves its result in a variable. The last
// line turns it into a module.
const expected = `/*!
@supabase/supabase-js ${version}, dist/umd/supabase.js from npm. Do not edit: see docs/OPERATIONS.md §6.

It includes parts of two others, under the same licence as its own:
Phoenix, ${copyright("@supabase", "phoenix", "LICENSE.md")}
iceberg-js, ${copyright("iceberg-js", "LICENSE")}

${read(PACKAGE, "LICENSE")}
*/
${read(PACKAGE, "dist", "umd", "supabase.js")}
export const { createClient } = supabase;
`;

if (process.argv.includes("--write")) {
    writeFileSync(COPY, expected);
} else if (`${read(COPY)}\n` !== expected) {
    console.error(`✗ js/vendor/supabase-js.js is not @supabase/supabase-js ${version} as published on npm.`);
    process.exit(1);
}

console.log(`js/vendor/supabase-js.js is @supabase/supabase-js ${version}, unchanged.`);
