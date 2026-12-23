// What somebody agrees to when they sign up, and the version of each text: the
// date on which it last changed in a way that matters. The database refuses an
// account that lacks one, or has an older version (public.required_agreements,
// supabase/migrations/0062_sign_up_agreements.sql). Change both, website first.
export const SIGN_UP_STATEMENTS = {
    age_13: "2026-12-23",
    us_resident: "2026-12-23"
};

// null: not published. Nobody is asked to agree to a text that is not there.
export const TERMS_VERSION = null;
export const PRIVACY_VERSION = null;

// Both or neither: one checkbox covers them.
export function getPublishedPolicies(terms = TERMS_VERSION, privacy = PRIVACY_VERSION) {
    return terms && privacy ? { terms, privacy } : null;
}
