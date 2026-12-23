import { supabase } from "../core/supabase.js";

// Limits, and what is kept, are up to report_client_error() (see
// supabase/migrations/0065_client_errors.sql).
export async function reportClientError({ page, message, stack, userAgent }) {
    const { error } = await supabase.rpc("report_client_error", {
        p_page: page,
        p_message: message,
        p_stack: stack,
        p_user_agent: userAgent
    });

    if (error) throw error;
}
