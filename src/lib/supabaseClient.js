import { createClient } from '@supabase/supabase-js';
// CR-16: the URL and anon key now come from the .env file (see src/lib/config.js).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';


// التحقق من وجود البيانات
const hasSupabaseConfig = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let supabase;

if (hasSupabaseConfig) {
  // ده السطر اللي هينور الشاشة يا قائد
  // CR-28 item 7: the Google sign-in comes back with its token in the URL fragment; Supabase
  // must not read it as one of its own sessions (the app never signs in through Supabase).
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { detectSessionInUrl: false } });
} else {
  console.error('[Supabase] البيانات ناقصة يا قائد!');
  // ده لضمان إن الموقع ما يضربش لو الداتا مش موجودة
  supabase = {
    from: () => ({
      select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }),
      insert: () => Promise.resolve({ error: null }),
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) })
    })
  };
}

// تصدير الكلاينت والـ flags اللي الكود بتاعك بيحتاجها
export { supabase, hasSupabaseConfig };
export const hasSupabaseClient = hasSupabaseConfig;
