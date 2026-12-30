import { createClient } from "../vendor/supabase-js.js";

import {
    SUPABASE_URL,
    SUPABASE_KEY
} from "./config.js";
import { fetchWithTimeLimit } from "./requestTimeLimit.js";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY,
    { global: { fetch: (input, init) => fetchWithTimeLimit(input, init) } }
);
