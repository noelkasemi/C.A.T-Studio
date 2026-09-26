export const MAILCHIMP_OAUTH_CALLBACK_PATH = "/api/mailchimp/callback";

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

/**
 * Mailchimp's app registration form requires 127.0.0.1 over localhost for
 * local development redirect URIs — a mismatch between the two fails
 * validation even though they resolve to the same machine, so this is
 * deliberately NOT the same PUBLIC_BASE_URL-based localhost origin Kit uses
 * (see src/kit/oauthConfig.ts).
 */
export const MAILCHIMP_OAUTH_REDIRECT_URI = `https://127.0.0.1:${PORT}${MAILCHIMP_OAUTH_CALLBACK_PATH}`;
