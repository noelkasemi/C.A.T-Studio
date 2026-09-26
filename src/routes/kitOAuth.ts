import { Router } from "express";
import { buildKitAuthorizeUrl, exchangeCodeForTokens } from "../kit/kitOAuth.js";
import { getCurrentAccount } from "../kit/kitApiClient.js";
import { getClient, saveKitConnection } from "../clients/clientStore.js";
import { KIT_OAUTH_CALLBACK_PATH } from "../kit/oauthConfig.js";

export const kitOAuthRouter = Router();

/** Clicking "Kit" on a client's Platform Connection navigates here (full page redirect, not fetch). */
kitOAuthRouter.get("/api/kit/authorize", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
  const client = clientId ? await getClient(clientId) : undefined;
  if (!client) {
    res.status(400).send("Unknown client — save the client first, then connect Kit.");
    return;
  }
  res.redirect(buildKitAuthorizeUrl(clientId));
});

kitOAuthRouter.get(KIT_OAUTH_CALLBACK_PATH, async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const clientId = typeof req.query.state === "string" ? req.query.state : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";

  if (oauthError) {
    res.redirect(`/?kitConnectError=${encodeURIComponent(oauthError)}`);
    return;
  }
  if (!code || !clientId) {
    res.status(400).send("Missing code or state from Kit's OAuth redirect.");
    return;
  }

  const client = await getClient(clientId);
  if (!client) {
    res.status(400).send("That client no longer exists.");
    return;
  }

  try {
    const tokens = await exchangeCodeForTokens(code);
    const account = await getCurrentAccount(tokens.accessToken);
    await saveKitConnection(clientId, tokens, account.account.name);
    res.redirect(`/?kitConnected=${encodeURIComponent(clientId)}`);
  } catch (err) {
    console.error("[kit-oauth-callback]", err);
    const message = err instanceof Error ? err.message : "Unknown error";
    res.redirect(`/?kitConnectError=${encodeURIComponent(message)}`);
  }
});
