/*
 * Supabase connection for the login proof of concept (login.html).
 *
 * Only the project URL and the PUBLISHABLE key belong here. The publishable
 * key is meant to be public: it identifies the app, not a user, and every
 * request made with it runs as the `anon` role.
 *
 * NEVER put a secret key (sb_secret_…), the legacy service_role key, the
 * database password or connection string, or any team member's code here.
 *
 * Development project only: team-workspace-dev (puxzezsefkbhbyjecbfm).
 * Paste its publishable key (Dashboard → Project Settings → API Keys).
 */
window.TW_SUPABASE = {
  url: 'https://puxzezsefkbhbyjecbfm.supabase.co',
  publishableKey: 'sb_publishable_D5RSymXqW8_PALbGFTYQuA_EDFB4PVy'
};
