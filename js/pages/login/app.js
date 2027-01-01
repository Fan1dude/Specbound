import { loadNavbar, loadFooter } from "../../core/layout.js";
import { supabase } from "../../core/supabase.js";
import { showToast } from "../../core/toast.js";
import { createBotCheck } from "../../core/botCheck.js";
import { ensureProfile } from "../../repositories/profileRepository.js";
import { redeemBetaInvite } from "../../repositories/communityRepository.js";
import { getSafeRedirectTarget } from "../../utils/safeRedirect.js";
import { emailErrorMessage } from "../../utils/emailErrorMessage.js";
import { signInErrorMessage } from "../../utils/signInErrorMessage.js";

loadNavbar("../");
loadFooter("../");

// "../index.html" is this page's own long-standing default — unchanged
// for a direct visit or an unsafe/missing ?redirect=. getSafeRedirectTarget()
// (js/utils/safeRedirect.js) is the one place that decides what counts as
// safe; this file never re-implements that check itself.
const rawRedirect = new URLSearchParams(window.location.search).get("redirect");
const redirectTarget = getSafeRedirectTarget(rawRedirect, "../index.html");

// Carries a real continuation forward across "Create one" too, so
// switching to Signup and back doesn't drop it. Left untouched (the
// plain static "signup.html" from the markup) when there's nothing worth
// preserving, rather than adding a no-op "?redirect=..%2Findex.html".
const signupLink = document.querySelector('.auth-switch a[href="signup.html"]');

if (signupLink && redirectTarget !== "../index.html") {
    signupLink.href = `signup.html?redirect=${encodeURIComponent(redirectTarget)}`;
}

const loginForm = document.getElementById("loginForm");
const loginSubmit = document.getElementById("loginSubmit");
const botCheck = createBotCheck(loginSubmit, { action: "login" });
botCheck.start();

// For somebody whose first email got lost. Shown only after the service has
// said that the password is right and the address is not confirmed.
const confirmEmail = document.getElementById("confirmEmail");
const confirmEmailMessage = document.getElementById("confirmEmailMessage");
const confirmEmailResend = document.getElementById("confirmEmailResend");
let unconfirmedEmail = null;

function askToConfirm(email) {
    unconfirmedEmail = email;
    confirmEmail.hidden = false;
    confirmEmailMessage.textContent = "Confirm your email address first: open the link in the email we sent you. It can be in your spam folder.";
    // Also reads the message to somebody who uses a screen reader.
    confirmEmailResend.focus();
}

confirmEmailResend.addEventListener("click", async () => {
    confirmEmailResend.disabled = true;
    confirmEmailResend.textContent = "Sending...";
    confirmEmailMessage.textContent = await resendConfirmation(unconfirmedEmail);
    confirmEmailResend.disabled = false;
    confirmEmailResend.textContent = "Send the Email Again";
});

// Returns what to tell the visitor.
async function resendConfirmation(email) {
    let captchaToken;

    try {
        captchaToken = await botCheck.getToken();
    } catch (checkError) {
        return checkError.message;
    }

    const { error } = await supabase.auth.resend({ type: "signup", email, options: { captchaToken } });

    if (!error) return "We've sent it again. Open the newest email and its link, then sign in.";

    console.error("Confirmation email error:", { code: error.code, status: error.status, message: error.message });
    return emailErrorMessage(error);
}

function enableSignIn() {
    loginSubmit.disabled = false;
    loginSubmit.textContent = "Sign In";
}

loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    loginSubmit.disabled = true;
    loginSubmit.textContent = "Signing in...";
    confirmEmail.hidden = true;

    function giveUp(message) {
        showToast(message, "error");
        enableSignIn();
    }

    let captchaToken;

    try {
        captchaToken = await botCheck.getToken();
    } catch (checkError) {
        giveUp(checkError.message);
        return;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
        options: { captchaToken }
    });

    if (error?.code === "email_not_confirmed") {
        enableSignIn();
        askToConfirm(email);
        return;
    }

    if (error) {
        giveUp(signInErrorMessage(error));
        return;
    }

    // Confirms the auth.users trigger actually created a profiles row for
    // this account (see profileRepository.js's ensureProfile()) — cheap,
    // safe to call on every login, and the only way this page would ever
    // learn that something went wrong with an account's profile setup.
    try {
        await ensureProfile({ id: data.user.id });
    } catch (profileError) {
        console.error("Profile setup error:", profileError);
    }

    // Milestone 22 §10 — the realistic path this actually redeems
    // through: signup couldn't do it directly (no session exists yet
    // when email confirmation is required, see signup/app.js), so the
    // code captured in user_metadata at signup is redeemed here, on
    // first login, once a real session exists. Silently logged, never
    // toasted or blocking navigation: on every login AFTER the first,
    // this is an expected no-op (the code is already used by this same
    // account), not a real failure worth alarming a returning user
    // about.
    const inviteCode = data.user.user_metadata?.invite_code;

    if (inviteCode) {
        try {
            await redeemBetaInvite(inviteCode);
        } catch (inviteError) {
            console.error("Invite code redemption error (expected on repeat logins):", inviteError);
        }
    }

    window.location.href = redirectTarget;
});