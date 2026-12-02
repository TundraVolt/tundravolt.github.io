/* =====================================================================
   TUNDRAHOME — settings
   Paste the values from your NEW Supabase project here
   (Supabase → Project Settings → API / API Keys).
   The anon / publishable key is safe to put on a public website.
   NEVER put the service_role / secret key here.
   ===================================================================== */
const SUPABASE_URL      = "https://zlngxlravocnkpnzxxzl.supabase.co"
                            .trim().replace(/\/rest\/v1\/?$/,'').replace(/\/+$/,'');
const SUPABASE_ANON_KEY = "sb_publishable_wRXAchXQZspWkYAmy6jljQ_DzXyWjHM".trim();

// Web Push public key (see README → Notifications). Leave as is until you set up push.
const VAPID_PUBLIC_KEY  = "PASTE_YOUR_VAPID_PUBLIC_KEY";

// Usernames become username@this-domain behind the scenes (no emails are ever sent).
// Keep this value: existing logins were created with it.
const EMAIL_DOMAIN      = "tundravolt-users.app";

const APP_NAME = "TundraHome";
const APP_TAGLINE = "Rent, Water & Electric Billing";
const CREDIT   = "Developed by Tundra Digital · © 2026 All rights reserved.";

// Your contact, shown to landlords who need help (forgot password, payment questions)
const SUPPORT_CONTACT = "TundraHome Support (Tundra Digital)";
