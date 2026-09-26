import { Router } from "express";
import { buildMailchimpAuthorizeUrl, completeMailchimpLogin } from "../mailchimp/mailchimpOAuth.js";
import { getClient, saveMailchimpConnection } from "../clients/clientStore.js";
import { MAILCHIMP_OAUTH_CALLBACK_PATH } from "../mailchimp/oauthConfig.js";

export const mailchimpOAuthRouter = Router();

/** Clicking "Mailchimp" on a client's Platform Connection navigates here (full page redirect, not fetch). */
mailchimpOAuthRouter.get("/api/mailchimp/authorize", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
  const client = clientId ? await getClient(clientId) : undefined;
  if (!client) {
    res.status(400).send("Unknown client — save the client first, then connect Mailchimp.");
    return;
  }
  res.redirect(buildMailchimpAuthorizeUrl(clientId));
});

mailchimpOAuthRouter.get(MAILCHIMP_OAUTH_CALLBACK_PATH, async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const clientId = typeof req.query.state === "string" ? req.query.state : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";

  if (oauthError) {
    res.redirect(`/?mailchimpConnectError=${encodeURIComponent(oauthError)}`);
    return;
  }
  if (!code || !clientId) {
    res.status(400).send("Missing code or state from Mailchimp's OAuth redirect.");
    return;
  }

  const client = await getClient(clientId);
  if (!client) {
    res.status(400).send("That client no longer exists.");
    return;
  }

  try {
    const { tokens, accountName } = await completeMailchimpLogin(code);
    await saveMailchimpConnection(clientId, tokens, accountName);
    res.redirect(`/?mailchimpConnected=${encodeURIComponent(clientId)}`);
  } catch (err) {
    console.error("[mailchimp-oauth-callback]", err);
    const message = err instanceof Error ? err.message : "Unknown error";
    res.redirect(`/?mailchimpConnectError=${encodeURIComponent(message)}`);
  }
});
