// What to tell somebody whose password the auth service did not accept, or
// could not look at. Without this, a lost connection in Settings was called a
// wrong password, and a server error at sign-in was shown as "{}", which is
// what supabase-js makes of its text.
export function signInErrorMessage(error, wrongPassword = "The email or password is incorrect.") {
    if (error.code === "invalid_credentials" || error.message === "Invalid login credentials") return wrongPassword;
    if (error.status === 429) return "Too many tries. Wait a few minutes, then try again.";
    if (!error.status || error.status >= 500) return "Your password couldn't be checked. Check your connection and try again in a moment.";
    return error.message;
}
