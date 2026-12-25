"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import {
  adminClient,
  emailOTPClient,
  magicLinkClient,
  organizationClient,
  twoFactorClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { authMethod, organizationsEnabled } from "./app-config";

const conditionalClientPlugins = [];

if (authMethod === "otp") {
  conditionalClientPlugins.push(emailOTPClient());
} else if (authMethod === "magic-link") {
  conditionalClientPlugins.push(magicLinkClient());
}

if (organizationsEnabled) {
  conditionalClientPlugins.push(organizationClient());
}

export const authClient = createAuthClient({
  plugins: [
    adminClient(),
    // No twoFactorPage: the plugin would send the browser there with a bare
    // URL, dropping `?redirect=`. The login page navigates itself instead.
    twoFactorClient(),
    passkeyClient(),
    ...conditionalClientPlugins,
  ],
  fetchOptions: {
    // A lost connection has to resolve with an `error` like any other failure:
    // a rejection would leave the button waiting for it stuck. Reading the
    // body here covers a connection that drops halfway through the response.
    customFetchImpl: async (...args) => {
      try {
        const response = await fetch(...args);
        await response.clone().text();
        return response;
      } catch {
        return Response.json(
          { message: "Something went wrong. Please try again." },
          { status: 503 },
        );
      }
    },
  },
});
