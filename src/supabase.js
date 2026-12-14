import { createClient } from "@supabase/supabase-js";
import { CHURCH_ID } from "./church";

// The edge functions are shared by both churches. X-App-Id tells them which
// church's Firestore database and Backblaze prefix to use ("pf" | "vc").
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { global: { headers: { "x-app-id": CHURCH_ID } } }
);
