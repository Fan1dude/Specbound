import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A problem whose message is safe to show and to log.
export class Problem extends Error {}

export const sha256 = data => createHash("sha256").update(data).digest("hex");

// A checkout on Windows can have CRLF line ends, which the shell inside a container cannot read.
export const script = name => readFileSync(new URL(`../sql/${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

// Reads JSON that has one value on each line. Never all of it as one text, because for that Node has a limit.
export function rows(data) {
    const found = [];
    for (let at = 0, end; (end = data.indexOf("\n", at)) !== -1; at = end + 1) found.push(JSON.parse(data.toString("utf8", at, end)));
    return found;
}

const secrets = new Set();
export function hide(value) {
    if (value) secrets.add(String(value));
    return value;
}

export function mask(text) {
    let shown = String(text);
    for (const secret of secrets) shown = shown.replaceAll(secret, "***");
    return shown.replace(/(sbp_|sb_secret_|sb_publishable_|eyJ)[\w.-]+/g, "$1***");
}

// Every program starts in this tool's own folder. Windows looks for a program in the current folder before anywhere else,
// and that could be one where someone has put a "docker.exe".
export const HERE = fileURLToPath(new URL("..", import.meta.url));

// The exit code that means: not all is well, and this program has said why. Not 1, which Windows gives to a program that
// someone ends, and Node to one that fails unexpectedly.
export const SAID = 20;

// Runs a script of ours in a program of its own and waits for it. That can die without a word, for example if the memory
// runs out, and this one still knows. Returns its lines, whether all went well, and how it was cut off, if it was.
export function supervise(args, timeout) {
    const { status, signal, error, stdout } = spawnSync(process.execPath, args, { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", windowsHide: true, timeout, maxBuffer: Infinity });
    return { lines: stdout?.split("\n").filter(Boolean) ?? [], fine: status === 0, cut: [0, SAID].includes(status) ? "" : error?.code ?? signal ?? `exit ${status}` };
}

// Runs a program and returns what it prints. An error says which step failed, and quotes the program's own message
// only where that cannot hold personal data (`explain`). With `stay`, it returns the program itself as soon as that says
// something, and leaves its input open.
export function run(step, command, args, { input, env, cwd = HERE, explain = false, stay = false, timeout = 120_000 } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: true });
        const out = [], err = [];
        let late = false;
        const timer = setTimeout(() => { late = true; child.kill(); }, timeout);
        child.stdout.on("data", chunk => {
            if (!stay) return out.push(chunk);
            clearTimeout(timer);
            resolve(child);
        });
        child.stderr.on("data", chunk => err.push(chunk));
        child.stdin.on("error", () => {}); // It may stop reading early; the exit code tells.
        child.on("error", error => { clearTimeout(timer); reject(new Problem(`${step}: could not start (${error.code})`)); });
        child.on("close", code => {
            clearTimeout(timer);
            if (code === 0) return resolve(Buffer.concat(out));
            // The Supabase CLI puts the message on its normal output when that is JSON. Another program's could be personal data.
            const words = Buffer.concat(err).toString().trim() || (explain === "json" && /"message":"([^"]+)/.exec(Buffer.concat(out).toString())?.[1]) || "";
            const said = explain ? words.split(/\r?\n/).slice(-3).join(" | ").slice(-400) : "";
            reject(new Problem(mask(`${step}: ${late ? "took too long" : `failed (exit ${code})`}${said && `: ${said}`}`)));
        });
        if (!stay) child.stdin.end(input);
    });
}
