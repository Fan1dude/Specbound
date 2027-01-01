import { BOT_CHECK_REFUSED, isBotCheckError } from "./signInErrorMessage.js";

// What to tell somebody who asked for an email that was not sent. The service
// uses one code for two limits: one email a minute for each person, and a
// number an hour for the whole site, which is nobody's own fault.
export function emailErrorMessage(error) {
    if (isBotCheckError(error)) return BOT_CHECK_REFUSED;
    if (error.code === "over_email_send_rate_limit") {
        return /after \d+ second/.test(error.message)
            ? "We sent you an email less than a minute ago. Check your inbox and your spam folder, or try again in a minute."
            : "We can't send any more emails right now. Try again in an hour.";
    }
    if (error.status === 429) return "Too many tries. Wait a few minutes, then try again.";
    return "The email couldn't be sent. Try again in a few minutes. If that doesn't help, write to support@specboundapp.com.";
}
