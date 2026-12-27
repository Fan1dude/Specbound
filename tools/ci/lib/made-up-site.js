// A made-up Specbound for check-pages.js: a few people and projects, and just
// enough of Supabase's API to show every page with them. It answers inside the
// browser of the test, so nothing reaches the internet and no Docker is needed.
//
// It is NOT a test of the database: it knows no access rules and stores
// nothing. supabase/tests/ covers those. A request it has no answer for is
// reported, so a page cannot pass because its content quietly never came.

export const API = "https://made-up.example";

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const id = (kind, n) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LONG_WORD = "Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbauunterbeamtengesellschaft";
const LONG_ADDRESS = "https://example.com/a/really/long/address/without/any/label/that/goes/on/and/on.html?with=parameters";

const person = (n, username, more = {}) => ({
    id: id(1, n), username, display_name: null, bio: null, location: null, website: null, github: null, youtube: null,
    avatar_url: null, avatar_path: null, created_at: ago(300 - n), followers_count: 0, following_count: 0, headline: null,
    featured_build_id: null, onboarding_welcomed_at: ago(200), guidelines_accepted_at: ago(200),
    guidelines_accepted_version: "2026-08-11", building_since_year: null, ...more
});

export const PEOPLE = {
    ana: person(1, "ana_builds", {
        display_name: "Ana Example", headline: "Builds quiet desks and small robots", bio: "I document every build from the first sketch.\nMostly walnut and too many LEDs.",
        location: "Portland, Oregon", website: "https://example.com", github: "https://github.com/example", youtube: "https://youtube.com/@example",
        building_since_year: 2012, followers_count: 2, following_count: 1, featured_build_id: id(2, 1)
    }),
    long: person(2, "the_longest_username_possible1", {
        display_name: "Bartholomew Maximilian Featherstonehaugh-Cholmondeley the Third of Example",
        headline: "Restores vintage workstations, designs open-source keyboards and writes about every single one of them here",
        bio: `${LONG_WORD} and more words that go on for a while.`, location: "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch, Wales",
        website: LONG_ADDRESS, followers_count: 1, building_since_year: 1994
    }),
    mo: person(3, "mo_the_moderator", { following_count: 1 }),
    nobody: person(4, "nothing_here_yet", { onboarding_welcomed_at: null, guidelines_accepted_at: null, guidelines_accepted_version: null })
};
const { ana, long, mo, nobody } = PEOPLE;

const inventory = {
    schemaVersion: 1, currency: "USD", categories: [{
        id: id(9, 1), name: "Displays, arms and everything that is screwed to the back", templateId: null, sortOrder: 0, items: [
            ["Walnut standing desk, 160 cm", { originalUrl: "https://www.amazon.com/dp/B000000000", retailerName: "Amazon", listedPriceCents: 64900, listedPriceCurrency: "USD", pricePaid: { cents: 58900, isFree: false }, sourceType: "retailer" }],
            ["Hand-me-down lamp", { pricePaid: { cents: null, isFree: true }, sourceType: "gifted", sourceName: "Grandparents" }],
            ["UltraWideCurvedGamingMonitor49InchDQHD240HzWithAVeryLongModelNumberABCDEFG-1234567890", { pricePaid: { cents: 119999900, isFree: false }, sourceType: "marketplace", sourceName: "Neighbourhood marketplace" }]
        ].map(([title, more], i) => ({
            id: id(9, 10 + i), title, originalUrl: null, retailerName: null, listedPriceCents: null, listedPriceCurrency: null,
            metadataFetchedAt: null, pricePaid: { cents: null, isFree: false }, sourceType: "other", sourceName: null, sortOrder: i, ...more
        }))
    }]
};
const resources = [{ label: "Drawings and cut list", url: "https://example.com/drawings" }, { label: "", url: LONG_ADDRESS }];

const project = (n, owner, slug, title, category, more = {}) => ({
    id: id(2, n), user_id: owner.id, title, slug, description: "A made-up project with a sentence about it.", category, status: "in_progress",
    image_url: `projects/${id(3, n)}/cover.jpg`, specifications: {}, setup_inventory: null, tags: "", likes_count: 0, views: n, featured: false,
    featured_order: null, metadata: {}, progress: 40, visibility: "public", archived_at: null, created_at: ago(20 + n), updated_at: ago(n), ...more
});

const builds = [
    project(1, ana, "walnut-desk", "Quiet walnut desk for two people", "setup", {
        description: "A shared desk with one long top and no visible cables.\n\nEverything can be taken apart with one hex key.", tags: "walnut,standing desk,cable management",
        specifications: { desk: "Walnut top on a steel frame", monitor: "Two 27 inch 4K screens", keyboard: "Split, low profile" }, setup_inventory: inventory,
        likes_count: 2, views: 412, featured: true, featured_order: 1, progress: 68
    }),
    project(2, long, "long-workstation", "Supercalifragilisticexpialidocious Water-Cooled Workstation With Two Graphics Cards, Rebuilt Again", "pc_build", {
        description: `${LONG_WORD}. ${"A long description that keeps going. ".repeat(12)}`, tags: "watercooling,small form factor build abcdef,threadripper",
        specifications: { cpu: "AMD Ryzen Threadripper PRO 7995WX 96-Core", gpu: "2 x NVIDIA RTX 6000 Ada Generation 48 GB", ram: "512 GB DDR5-5600 ECC Registered" }, views: 1234567
    }),
    project(3, long, "plant-waterer", "Tiny plant waterer", "arduino", { status: "completed", progress: 100 }),
    project(4, long, "small-arm", "Small arm", "robotics", { status: "planning", progress: 0, image_url: null }),
    project(5, ana, "printer-enclosure", "Printer enclosure", "printing", { status: "paused", progress: 65, updated_at: ago(60) }),
    project(6, ana, "rack", "Rack in a cupboard", "homelab", { status: "completed", progress: 100, archived_at: ago(3) })
];

const revisions = builds.flatMap((build, b) => Array.from({ length: b === 0 ? 5 : 1 }, (_, i) => ({
    id: id(4, b * 10 + i), build_id: build.id, user_id: build.user_id, title: i === 1 ? "Rebuilt the whole cable management after the second monitor arm bent the back plate" : i ? "Oiled the top" : "First version",
    description: i === 1 ? `The new tray sits further back.\n\nIt holds everything, including the ${LONG_WORD}.` : "A short note.", version: `v1.${i}`, progress: Math.min(100, build.progress + i),
    image_url: build.image_url, update_type: i ? "update" : "initial", hours_worked: null, milestone: i === 0, attachments: [], created_at: ago(20 - i * 3),
    snapshot_title: build.title, snapshot_description: build.description, category: build.category, specifications: build.specifications, resources,
    setup_inventory: build.setup_inventory, status: build.status, tags: build.tags,
    reason: i === 1 ? "The arm needed more clearance than the drawing showed." : null, learned: i === 1 ? "Measure twice." : null, next_step: i === 4 ? "Print the last three clips" : null
})));

const drafts = [
    ...builds.map((build, i) => ({ ...build, id: id(3, i + 1), published_build_id: build.id, cover_media_id: build.image_url ? id(5, i + 1) : null, resources })),
    { ...project(7, ana, null, "A draft with a really long working title that nobody has shortened yet", "pc_build"), id: id(3, 7), published_build_id: null, cover_media_id: null, resources: [] },
    { ...project(8, nobody, null, "", "robotics", { description: "", progress: 0, status: "planning" }), id: id(3, 8), published_build_id: null, cover_media_id: null, resources: [] }
];

const comment = (n, who, body, more = {}) => ({ id: id(6, n), build_id: id(2, 1), user_id: who.id, parent_comment_id: null, body, created_at: ago(9 - n), deleted_at: null, ...more });
const comments = [
    comment(1, mo, "Lovely. How deep is the top?"),
    comment(2, ana, "75 cm, so both screens fit.", { parent_comment_id: id(6, 1) }),
    comment(3, long, `${LONG_WORD}! ${LONG_ADDRESS}`, { parent_comment_id: id(6, 1) }),
    comment(4, mo, null, { deleted_at: ago(1) })
];

const notice = (n, type, actor, more = {}) => ({ id: id(7, n), recipient_id: ana.id, actor_id: actor?.id ?? null, type, build_id: null, comment_id: null, read_at: n > 3 ? ago(1) : null, created_at: ago(n), ...more });

const TABLES = {
    profiles: Object.values(PEOPLE),
    builds,
    build_revisions: revisions,
    project_drafts: drafts,
    project_media: drafts.filter((draft) => draft.cover_media_id).flatMap((draft, i) => [1, 2].map((n) => ({ id: n === 1 ? draft.cover_media_id : id(5, 100 + i), draft_id: draft.id, storage_path: `projects/${draft.id}/${n}.jpg`, display_order: n, alt_text: n === 1 ? "The finished desk" : "", created_at: ago(n) }))),
    revision_media: revisions.flatMap((revision, i) => [1, 2].map((n) => ({ id: id(8, i * 10 + n), revision_id: revision.id, storage_path: `projects/x/${n}.jpg`, display_order: n, alt_text: n === 1 ? "The finished desk" : "", is_cover: n === 1, created_at: ago(n) }))),
    comments,
    follows: [[mo, ana], [long, ana], [ana, long]].map(([a, b], i) => ({ id: id(10, i), follower_id: a.id, following_id: b.id, created_at: ago(i + 1) })),
    likes: [{ id: id(11, 1), build_id: id(2, 1), user_id: mo.id, created_at: ago(1) }],
    saved_builds: [{ id: id(12, 1), build_id: id(2, 2), user_id: ana.id, created_at: ago(1) }],
    notifications: [
        notice(1, "comment", mo, { build_id: id(2, 1), comment_id: id(6, 1) }), notice(2, "reply", long, { build_id: id(2, 1), comment_id: id(6, 3) }),
        notice(3, "follow", long), notice(4, "like", mo, { build_id: id(2, 1) }), notice(5, "feedback_reviewed", null), notice(6, "report_resolved", null)
    ],
    content_reports: [["build", id(2, 2), "Made-up report. ".repeat(12), "open"], ["comment", id(6, 3), "Made-up short reason", "open"], ["comment", id(6, 1), "An older report", "reviewed"]]
        .map(([target_type, target_id, reason, status], i) => ({ id: id(13, i), reporter_id: long.id, target_type, target_id, reason, status, reviewed_by: status === "open" ? null : mo.id, reviewed_at: status === "open" ? null : ago(1), created_at: ago(i + 2) })),
    feedback_submissions: [["bug", "The button did nothing on my phone.", "open"], ["feature_request", `Please add ${"a very long wish ".repeat(15)}`, "open"], ["general", "Thank you.", "reviewed"]]
        .map(([category, message, status], i) => ({ id: id(14, i), user_id: ana.id, category, message, page_url: "/pages/explore.html?with=a&long=address&that=goes&on=and&on=for&a=while", status, created_at: ago(i + 1), status_updated_at: status === "open" ? null : ago(1) })),
    social_connections: [],
    saved_setup_categories: [{ id: id(15, 1), user_id: ana.id, name: "Cables", normalized_name: "cables", created_at: ago(5), updated_at: ago(5) }],
    agreements: Object.values(PEOPLE).flatMap((who) => ["age_13", "us_resident"].map((document) => ({ user_id: who.id, document, version: "2026-12-23", agreed_at: ago(3) }))),
    components: [{ id: id(16, 1), canonical_name: "AMD Ryzen 7 9800X3D", manufacturer: "AMD", technology_id: "pc_build", field_key: "cpu" }, ...["Example View 27", "Example View 32 Ultrawide"].map((canonical_name, n) => ({ id: id(16, n + 2), canonical_name, manufacturer: "Example Displays", technology_id: "setup", field_key: "monitor" }))],
    component_aliases: []
};

const FUNCTIONS = {
    get_activity_feed: () => revisions.map((revision) => ({ id: revision.id, build_id: revision.build_id, user_id: revision.user_id, activity_type: revision.update_type === "initial" ? "new_project" : "new_revision", version: revision.version, created_at: revision.created_at })),
    get_public_profile_roles: ({ p_user_id }) => (p_user_id === mo.id ? [{ role: "staff" }, { role: "moderator" }] : []),
    record_build_view: () => null,
    report_client_error: () => null
};

// --- The part of PostgREST that the site uses ---------------------------------

const text = (value) => (value === null || value === undefined ? null : String(value));
const splitList = (list) => list.match(/"(?:[^"\\]|\\.)*"|\((?:[^()]|\([^()]*\))*\)|[^,()]+(?:\([^()]*\))?/g)?.map((part) => part.trim()) ?? [];
const unquote = (value) => (value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, "$1") : value);

function matches(row, column, condition) {
    const [, not, operator, raw] = condition.match(/^(not\.)?([a-z]+)\.(.*)$/s) ?? [];
    const value = text(row[column]);
    const wanted = operator === undefined ? "" : unquote(raw);
    const compare = {
        eq: () => value === wanted,
        neq: () => value !== wanted,
        gt: () => value > wanted,
        gte: () => value >= wanted,
        lt: () => value < wanted,
        lte: () => value <= wanted,
        is: () => String(value) === wanted,
        in: () => splitList(raw.slice(1, -1)).map(unquote).includes(value),
        ilike: () => value !== null && new RegExp(`^${wanted.replace(/\\(.)|[%*]|_|[.+?^${}()|[\]\\]/gs, (all, kept) => (kept ? `\\${kept}` : all === "%" || all === "*" ? ".*" : all === "_" ? "." : `\\${all}`))}$`, "is").test(value)
    }[operator];
    if (!compare) throw new Error(`no made-up answer for the filter ${column}=${condition}`);
    return compare() !== Boolean(not);
}

const NOT_FILTERS = new Set(["select", "order", "limit", "offset", "columns", "on_conflict"]);

function readTable(name, params) {
    if (!TABLES[name]) throw new Error(`no made-up answer for the table ${name}`);
    let rows = [...TABLES[name]];
    for (const [key, condition] of params) {
        if (key === "or") {
            const any = splitList(condition.slice(1, -1)).map((part) => part.match(/^([a-z_]+)\.(.*)$/s).slice(1));
            rows = rows.filter((row) => any.some(([column, rest]) => matches(row, column, rest)));
        } else if (!NOT_FILTERS.has(key)) {
            const [table, column] = key.includes(".") ? key.split(".") : [null, key];
            rows = rows.filter((row) => matches(table ? builds.find((build) => build.id === row.build_id) ?? {} : row, column, condition));
        }
    }
    for (const part of (params.get("order") ?? "").split(",").filter(Boolean).reverse()) {
        const [column, direction] = part.split(".");
        rows.sort((a, b) => (a[column] === b[column] ? 0 : (a[column] ?? "") < (b[column] ?? "") ? -1 : 1) * (direction === "desc" ? -1 : 1));
    }
    const total = rows.length;
    if (params.has("limit")) rows = rows.slice(0, Number(params.get("limit")));
    // Only builds are ever asked for together with another table's rows.
    if (/\bbuilds!?/.test(params.get("select") ?? "")) rows = rows.map((row) => ({ ...row, builds: builds.find((build) => build.id === row.build_id) }));
    return { rows, total };
}

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#ffd27a"/><stop offset="1" stop-color="#b0413e"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/></svg>';

const base64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
export function sessionOf(who) {
    const user = { id: who.id, aud: "authenticated", role: "authenticated", email: `${who.username}@example.com`, email_confirmed_at: ago(9), app_metadata: { provider: "email" }, user_metadata: { username: who.username }, identities: [], created_at: ago(9) };
    const expires_at = Math.floor(Date.now() / 1000) + 36_000;
    return { access_token: `${base64({ alg: "none" })}.${base64({ sub: who.id, exp: expires_at, role: "authenticated" })}.none`, token_type: "bearer", expires_in: 36_000, expires_at, refresh_token: "made-up", user };
}
// The place where supabase-js looks for it.
export const SESSION_KEY = `sb-${new URL(API).hostname.split(".")[0]}-auth-token`;

const HEADERS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const json = (body, status = 200, headers = {}) => ({ status, contentType: "application/json", headers: { ...HEADERS, ...headers }, body: JSON.stringify(body) });

// What a Playwright route has to answer, for a request to API by `who` (or nobody).
export function answer(request, who) {
    const url = new URL(request.url());
    const method = request.method();
    const [, area, , ...rest] = url.pathname.split("/");
    if (method === "OPTIONS") return { status: 204, headers: HEADERS };
    if (area === "auth") return rest[0] === "user" && who ? json(sessionOf(who).user) : json({ message: "not signed in" }, 401);
    if (area === "storage") {
        if (method === "GET") return { status: 200, contentType: "image/svg+xml", headers: HEADERS, body: PICTURE };
        const sign = (path) => `/object/sign/project-images/${path}?token=made-up`;
        const { paths } = request.postDataJSON() ?? {};
        return json(paths ? paths.map((path) => ({ path, signedURL: sign(path), error: null })) : { signedURL: sign(rest.slice(3).join("/")) });
    }
    if (area === "rest" && rest[0] === "rpc") {
        if (!FUNCTIONS[rest[1]]) throw new Error(`no made-up answer for the function ${rest[1]}`);
        return json(FUNCTIONS[rest[1]](request.postDataJSON() ?? {}));
    }
    // The welcome dialog notes that it was seen. Nothing is stored here.
    if (area === "rest" && method === "PATCH" && rest[0] === "profiles") return { status: 204, headers: HEADERS };
    // The editor saves by itself, and wants the saved draft back.
    const saves = method === "PATCH" && rest[0] === "project_drafts";
    if (area !== "rest" || !(saves || ["GET", "HEAD"].includes(method))) throw new Error(`no made-up answer for ${method} ${url.pathname}`);
    const { rows, total } = readTable(rest[0], url.searchParams);
    if (saves) rows.forEach((row, n) => { rows[n] = { ...row, ...request.postDataJSON() }; });
    const headers = { "content-range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${total}` };
    if (!/pgrst\.object/.test(request.headers().accept ?? "")) return json(rows, 200, headers);
    return rows.length === 1 ? json(rows[0], 200, headers) : json({ code: "PGRST116", message: "not one row", details: `The result contains ${rows.length} rows` }, 406);
}
