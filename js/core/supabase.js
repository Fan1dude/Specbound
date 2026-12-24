import { createClient } from "../vendor/supabase-js.js";

import {
    SUPABASE_URL,
    SUPABASE_KEY
} from "./config.js";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);