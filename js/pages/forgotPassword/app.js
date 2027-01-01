import { loadNavbar, loadFooter } from "../../core/layout.js";
import { supabase } from "../../core/supabase.js";
import { createBotCheck } from "../../core/botCheck.js";
import { emailErrorMessage } from "../../utils/emailErrorMessage.js";

loadNavbar("../");
loadFooter("../");

const form = document.getElementById("forgotPasswordForm");
const submitButton = document.getElementById("forgotPasswordSubmit");
const messageEl = document.getElementById("forgotPasswordMessage");
const botCheck = createBotCheck(submitButton, { action: "password-reset" });
botCheck.start();

// Supabase's resetPasswordForEmail() already doesn't error for an email
// that has no matching account (that's a deliberate anti-enumeration
// behavior on their side) — but every response this page shows to the
// visitor is still written to say the same thing, on purpose. The exception
// is an email that could not be sent: whoever waits for it has to know. The
// service only tries to send one if there is an account, so an error does
// say that much, as its API does without this page.
const GENERIC_MESSAGE = "If an account exists for that email, we've sent a link to reset your password. Check your inbox.";

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = document.getElementById("email").value.trim();

    submitButton.disabled = true;
    submitButton.textContent = "Sending...";

    messageEl.textContent = await sendResetLink(email);
    messageEl.hidden = false;

    submitButton.disabled = false;
    submitButton.textContent = "Send Reset Link";
});

// Returns what to tell the visitor.
async function sendResetLink(email) {
    let captchaToken;

    try {
        captchaToken = await botCheck.getToken();
    } catch (checkError) {
        return checkError.message;
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: new URL("updatePassword.html", window.location.href).href,
        captchaToken
    });

    if (!error) return GENERIC_MESSAGE;

    console.error("Password reset request error:", { code: error.code, status: error.status, message: error.message });
    return emailErrorMessage(error);
}
