// Is the domain's DNS ready for sending email? Only reads public records, so
// anybody can run it, as often as they like:
//
//   node tools/email/check-dns.js            the mailbox at Microsoft 365
//   node tools/email/check-dns.js resend     the same, and Resend on mail.<domain>
//
// What each line is for: docs/EMAIL_READINESS.md. This shows that the records are
// there. Only a received email shows that the emails are really signed.
import { Resolver } from "node:dns/promises";
import { pathToFileURL } from "node:url";

const DOMAIN = "specboundapp.com";

// Every server that an SPF record allows, following its includes.
async function spfNames(lookup, name, seen = new Set()) {
    if (seen.has(name) || seen.size > 15) return seen;
    seen.add(name);
    const record = (await lookup("TXT", name)).find((text) => text.startsWith("v=spf1")) ?? "";
    for (const [, next] of record.matchAll(/(?:include:|redirect=)(\S+)/g)) await spfNames(lookup, next, seen);
    return seen;
}

// lookup(type, name) gives a list of strings, empty if there is nothing.
// Returns [what, is it right, what was found].
export async function checkDns(lookup, { resend = false } = {}) {
    const lines = [];
    const spf = (await lookup("TXT", DOMAIN)).filter((text) => text.startsWith("v=spf1"));
    const allowed = spf.length === 1 && (await spfNames(lookup, DOMAIN)).has("spf.protection.outlook.com");
    lines.push(["SPF names Microsoft, in exactly one record", allowed, spf.join(" | ") || "none"]);

    for (const selector of ["selector1", "selector2"]) {
        const name = `${selector}._domainkey.${DOMAIN}`;
        const target = (await lookup("CNAME", name))[0];
        const key = (await lookup("TXT", name)).some((text) => /\bp=\w/.test(text));
        lines.push([`DKIM ${selector} leads to a key`, key, target ? `${target}${key ? "" : ", but no key there yet"}` : "no record"]);
    }

    const dmarc = (await lookup("TXT", `_dmarc.${DOMAIN}`)).filter((text) => text.startsWith("v=DMARC1"));
    lines.push(["DMARC is there once", dmarc.length === 1, dmarc.join(" | ") || "none"]);
    const mx = await lookup("MX", DOMAIN);
    lines.push(["support@ still arrives at Microsoft", mx.length > 0 && mx.every((host) => host.endsWith(".mail.protection.outlook.com")), mx.join(", ") || "none"]);

    if (resend) {
        const sender = `send.mail.${DOMAIN}`;
        const key = (await lookup("TXT", `resend._domainkey.mail.${DOMAIN}`))[0];
        lines.push(["Resend: DKIM key", /\bp=\w/.test(key ?? ""), key ? `${key.slice(0, 24)}…` : "none"]);
        const resendSpf = (await lookup("TXT", sender)).filter((text) => text.startsWith("v=spf1"));
        lines.push(["Resend: SPF for its own name", resendSpf.length === 1 && resendSpf[0].includes("amazonses.com"), resendSpf.join(" | ") || "none"]);
        const bounces = await lookup("MX", sender);
        lines.push(["Resend: where bounced emails go", bounces.some((host) => /\.amazon(ses|aws)\.com$/.test(host)), bounces.join(", ") || "none"]);
    }
    return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    // Cloudflare's own resolver, because the one at home can remember old answers.
    const resolver = new Resolver({ timeout: 4000, tries: 2 });
    resolver.setServers(["1.1.1.1", "1.0.0.1"]);
    const lookup = async (type, name) => {
        try {
            return (await resolver.resolve(name, type)).map((entry) => Array.isArray(entry) ? entry.join("") : entry.exchange ?? entry);
        } catch (error) {
            if (["ENOTFOUND", "ENODATA"].includes(error.code)) return [];
            throw error;
        }
    };
    const lines = await checkDns(lookup, { resend: process.argv[2] === "resend" });
    for (const [what, isRight, found] of lines) console.log(`${isRight ? "ok     " : "MISSING"}  ${what}: ${found}`);
    process.exitCode = lines.every(([, isRight]) => isRight) ? 0 : 1;
}
