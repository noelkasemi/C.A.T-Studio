import { MAILCHIMP_OAUTH_REDIRECT_URI } from "./oauthConfig.js";
import type { MailchimpTokens } from "../clients/types.js";

const MAILCHIMP_AUTHORIZE_URL = "https://login.mailchimp.com/oauth2/authorize";
const MAILCHIMP_TOKEN_URL = "https://login.mailchimp.com/oauth2/token";
const MAILCHIMP_METADATA_URL = "https://login.mailchimp.com/oauth2/metadata";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — see .env.example`);
  return value;
}

/** `state` carries the client id through the redirect, same convention as Kit's flow (see src/kit/kitOAuth.ts). */
export function buildMailchimpAuthorizeUrl(clientId: string): string {
  const url = new URL(MAILCHIMP_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", requireEnv("MAILCHIMP_OAUTH_CLIENT_ID"));
  url.searchParams.set("redirect_uri", MAILCHIMP_OAUTH_REDIRECT_URI);
  url.searchParams.set("state", clientId);
  return url.toString();
}

/**
 * Unlike Kit, Mailchimp's token endpoint expects a form-urlencoded body, not
 * JSON — confirmed against Mailchimp's own OAuth guide.
 */
async function exchangeCodeForAccessToken(code: string): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: requireEnv("MAILCHIMP_OAUTH_CLIENT_ID"),
    client_secret: requireEnv("MAILCHIMP_OAUTH_CLIENT_SECRET"),
    redirect_uri: MAILCHIMP_OAUTH_REDIRECT_URI,
    code,
  });
  const res = await fetch(MAILCHIMP_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Mailchimp token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const parsed = (await res.json()) as { access_token: string };
  return parsed.access_token;
}

/**
 * Mailchimp has no single fixed API domain — every account's calls target
 * https://{dc}.api.mailchimp.com, and `dc` is only discoverable via this
 * metadata lookup after the token exchange. Its Authorization header uses
 * the "OAuth <token>" scheme, not "Bearer" — confirmed against Mailchimp's
 * own OAuth guide (their metadata example literally shows
 * `Authorization: OAuth ${access_token}`).
 */
async function fetchDatacenter(accessToken: string): Promise<string> {
  const res = await fetch(MAILCHIMP_METADATA_URL, {
    headers: { Authorization: `OAuth ${accessToken}` },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Mailchimp metadata endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const parsed = (await res.json()) as { dc: string };
  return parsed.dc;
}

/** The account's display name, from the datacenter-specific API root (the metadata endpoint itself doesn't reliably include one). */
async function fetchAccountName(accessToken: string, dc: string): Promise<string> {
  const res = await fetch(`https://${dc}.api.mailchimp.com/3.0/`, {
    headers: { Authorization: `OAuth ${accessToken}` },
  });
  if (!res.ok) return "Connected Mailchimp account";
  const parsed = (await res.json().catch(() => ({}))) as { account_name?: string };
  return parsed.account_name || "Connected Mailchimp account";
}

/**
 * Runs the full post-redirect flow: exchange code -> look up datacenter ->
 * look up account name. No refresh token handling — unlike Kit, Mailchimp
 * access tokens don't expire unless the user revokes access, so there's no
 * silent-renewal path needed here.
 */
export async function completeMailchimpLogin(code: string): Promise<{ tokens: MailchimpTokens; accountName: string }> {
  const accessToken = await exchangeCodeForAccessToken(code);
  const dc = await fetchDatacenter(accessToken);
  const accountName = await fetchAccountName(accessToken, dc);
  return { tokens: { accessToken, dc }, accountName };
}

/** Builds the datacenter-specific API base URL for a client's Mailchimp calls — never a shared constant, `dc` genuinely differs per account. */
export function mailchimpApiBase(tokens: MailchimpTokens): string {
  return `https://${tokens.dc}.api.mailchimp.com/3.0`;
}

export function mailchimpAuthHeader(tokens: MailchimpTokens): Record<string, string> {
  return { Authorization: `OAuth ${tokens.accessToken}` };
}
