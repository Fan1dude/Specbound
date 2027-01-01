import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDns } from "./check-dns.js";

const READY = {
    "TXT specboundapp.com": ["MS=ms1", "v=spf1 include:one.test -all"],
    "TXT one.test": ["v=spf1 include:spf.protection.outlook.com -all"],
    "CNAME selector1._domainkey.specboundapp.com": ["a.dkim.mail.microsoft"],
    "TXT selector1._domainkey.specboundapp.com": ["v=DKIM1; k=rsa; p=MIIB"],
    "CNAME selector2._domainkey.specboundapp.com": ["b.dkim.mail.microsoft"],
    "TXT selector2._domainkey.specboundapp.com": ["v=DKIM1; k=rsa; p=MIIC"],
    "TXT _dmarc.specboundapp.com": ["v=DMARC1; p=quarantine"],
    "MX specboundapp.com": ["specboundapp-com.mail.protection.outlook.com"],
    "TXT resend._domainkey.mail.specboundapp.com": ["p=MIGf"],
    "TXT send.mail.specboundapp.com": ["v=spf1 include:amazonses.com ~all"],
    "MX send.mail.specboundapp.com": ["feedback-smtp.us-east-1.amazonses.com"]
};
const wrong = async (changes, options) => (await checkDns(async (type, name) => ({ ...READY, ...changes })[`${type} ${name}`] ?? [], options))
    .filter(([, isRight]) => !isRight).map(([what]) => what);

test("everything there", async () => assert.deepEqual(await wrong({}, { resend: true }), []));
test("no DKIM, as on 2027-01-01", async () => assert.equal((await wrong({
    "CNAME selector1._domainkey.specboundapp.com": [], "TXT selector1._domainkey.specboundapp.com": [],
    "CNAME selector2._domainkey.specboundapp.com": [], "TXT selector2._domainkey.specboundapp.com": []
})).length, 2));
test("a DKIM record that leads nowhere is not enough", async () => assert.deepEqual(await wrong({ "TXT selector2._domainkey.specboundapp.com": [] }), ["DKIM selector2 leads to a key"]));
test("two SPF records cancel each other", async () => assert.equal((await wrong({ "TXT specboundapp.com": ["v=spf1 include:one.test -all", "v=spf1 include:amazonses.com ~all"] })).length, 1));
test("an SPF record that includes itself ends", async () => assert.equal((await wrong({ "TXT one.test": ["v=spf1 include:one.test -all"] })).length, 1));
test("mail for people that went to another service", async () => assert.deepEqual(await wrong({ "MX specboundapp.com": ["inbound.example.test"] }), ["support@ still arrives at Microsoft"]));
test("Resend only when asked for", async () => assert.deepEqual(await wrong({ "MX send.mail.specboundapp.com": [] }), []));
