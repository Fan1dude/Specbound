import { getBuilderPortfolioProfile, getProfileBuilds } from "../../repositories/profileRepository.js";
import { getCommentCountForBuilds } from "../../repositories/commentRepository.js";
import { getPublicDiscordConnection } from "../../repositories/discordRepository.js";
import { isFeatureEnabled } from "../../core/featureFlags.js";
import { getProfileRoles } from "../../repositories/communityRepository.js";
import { getAutomaticRole } from "../../services/communityRecognition.js";
import { getRecentBuilderRevisions } from "../../repositories/revisionRepository.js";
import { resolveBuildImageUrls } from "../../repositories/mediaRepository.js";
import { getCurrentUser } from "../../core/auth.js";
import { renderProfile } from "./renderProfile.js";
import { renderUnavailablePage } from "../../utils/unavailablePage.js";
import { buildBuilderJourney } from "./buildBuilderJourney.js";
import { cardGridSkeleton } from "../../utils/skeletons.js";

export async function loadProfile() {
    const params = new URLSearchParams(window.location.search);
    const userId = params.get("user");

    if (!userId) {
        window.location.replace("../index.html");
        return;
    }

    const loading = document.getElementById("profileLoading");
    if (loading) loading.innerHTML = cardGridSkeleton(3);

    // Every read below only ever needs userId — none of them actually
    // depend on each other's result, so firing them one at a time (the
    // original shape: profile, THEN builds, THEN comment count, THEN
    // currentUser, THEN discordConnection, THEN roles, THEN revisions)
    // paid for 6+ sequential network round-trips where one parallel
    // batch does. getCurrentUser() is already memoized per page load
    // (core/auth.js), so this doesn't add a second real request even
    // though loadNavbar() also calls it concurrently.
    // Beta launch gate (js/core/featureFlags.js) — while `discordConnections`
    // is off, no Discord connection data is requested for this profile at
    // all (getPublicDiscordConnection() itself also refuses while the flag
    // is off, but gating here too means no request is even attempted, not
    // just one that returns nothing).
    const discordConnectionsEnabled = isFeatureEnabled("discordConnections");

    const [
        profileResult,
        rawBuildsResult,
        currentUserResult,
        discordConnectionResult,
        manualRolesResult,
        revisionsResult
    ] = await Promise.allSettled([
        getBuilderPortfolioProfile(userId),
        getProfileBuilds(userId),
        getCurrentUser(),
        discordConnectionsEnabled ? getPublicDiscordConnection(userId) : Promise.resolve(null),
        getProfileRoles(userId),
        getRecentBuilderRevisions(userId)
    ]);

    if (profileResult.status === "fulfilled" && !profileResult.value) {
        renderUnavailablePage({
            title: "Builder Archive unavailable",
            description: "This account may have been deleted, or the link may be wrong.",
            link: { href: "explore.html", label: "Explore Projects" }
        });
        return;
    }

    // Primary: the profile itself and its published projects — this IS
    // the page. A failure in either means there's nothing real to show.
    if (profileResult.status === "rejected" || rawBuildsResult.status === "rejected") {
        console.error("Profile load error:", profileResult.reason || rawBuildsResult.reason);
        showLoadError();
        return;
    }

    const profile = profileResult.value;

    // Secondary: pure cosmetic/supplementary data. A failure in any of
    // these shouldn't take down an otherwise-successfully-loaded profile
    // — each falls back to an empty/default value, same as the
    // trigger-maintained counters elsewhere in this app.
    let currentUser = null;

    if (currentUserResult.status === "fulfilled") {
        currentUser = currentUserResult.value;
    } else {
        console.error("Current user load error:", currentUserResult.reason);
    }

    // Milestone 22 §4.8 — omitted (not an empty error state) if the
    // builder hasn't connected Discord, or has but not made it public;
    // both look identical to a visitor (null), same as any other
    // optional profile field.
    let discordConnection = null;

    if (discordConnectionResult.status === "fulfilled") {
        discordConnection = discordConnectionResult.value;
    } else {
        console.error("Discord connection load error:", discordConnectionResult.reason);
    }

    // The viewer's own roles — only ever used to decide whether to show
    // the moderator/staff role-management control (§13 phase 5), never
    // the actual security boundary (grant_profile_role()/
    // revoke_profile_role() re-check this server-side regardless). Only
    // fetched for a signed-in viewer who isn't looking at their own
    // profile — a moderator managing their own roles isn't a real flow.
    // These three need an answer from above, but not each other's.
    const [resolvedBuilds, commentCount, viewerRoles] = await Promise.all([
        resolveBuildImageUrls(rawBuildsResult.value).catch(error => {
            console.error("Profile load error:", error);
            return null;
        }),
        getCommentCountForBuilds(rawBuildsResult.value.map(build => build.id)).catch(error => {
            console.error("Comment count load error:", error);
            return 0;
        }),
        currentUser && currentUser.id !== userId
            ? getProfileRoles(currentUser.id).catch(error => {
                console.error("Viewer roles load error:", error);
                return [];
            })
            : []
    ]);

    if (!resolvedBuilds) {
        showLoadError();
        return;
    }

    // Every card on this page is this same profile's own project — attach
    // it once here rather than a per-build lookup.
    const builds = resolvedBuilds.map(build => ({ ...build, profiles: profile }));

    // Milestone 22 §5 — the automatic role is always computable (pure
    // function over data already in hand, no fetch); manually-granted
    // roles need their own small, non-blocking read. A failure here just
    // means the manual-role badges are momentarily missing, never a
    // broken page — the automatic role still renders regardless.
    const roles = [getAutomaticRole(profile, builds)];

    if (manualRolesResult.status === "fulfilled") {
        roles.push(...manualRolesResult.value);
    } else {
        console.error("Profile roles load error:", manualRolesResult.reason);
    }

    // Builder Journey (spec §17.3/§17.4) — a capped recent-revisions
    // fetch, synthesized into a curated top-10 timeline. The fetch
    // itself only needs userId (already run above, in parallel with
    // everything else); only worth *using* when there's at least one
    // public build.
    let journeyEvents = [];

    if (builds.length) {
        if (revisionsResult.status === "fulfilled") {
            try {
                journeyEvents = buildBuilderJourney(builds, revisionsResult.value);
            } catch (error) {
                console.error("Builder journey load error:", error);
            }
        } else {
            console.error("Builder journey load error:", revisionsResult.reason);
        }
    }

    await showPage(() => renderProfile({ profile, builds, commentCount, currentUser, journeyEvents, discordConnection, roles, viewerRoles }));
}

function showLoadError() {
    renderUnavailablePage({
        title: "Builder Archive unavailable",
        description: "This Builder Archive could not be loaded. Check your connection and try again."
    });
}

// Shows the sections once they are filled, also if that fails half-way. The grey
// cards go first: the part above them grows step by step, and would push them.
async function showPage(render) {
    document.getElementById("profileLoading")?.replaceChildren();

    try {
        await render();
    } finally {
        document.getElementById("main")?.classList.remove("is-loading");
    }
}
