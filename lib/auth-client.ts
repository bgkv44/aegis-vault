"use client";

import { createAuthClient } from "better-auth/react";
import { twoFactorClient, usernameClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

export const authClient = createAuthClient({
  plugins: [
    usernameClient({ displayUsername: false }),
    twoFactorClient(),
    passkeyClient(),
  ],
});
