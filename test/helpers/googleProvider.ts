import { randomUUID } from "node:crypto";

/** Fake provider boundary, never an application credential-verification bypass. */
export function createGoogleProviderFixture() {
  const profiles = new Map<string, Record<string, unknown>>();
  const codes = new Map<string, Record<string, unknown>>();
  const accessTokens = new Map<string, Record<string, unknown>>();
  let originalFetch: typeof fetch;
  let originalClientId: string | undefined;
  let originalClientSecret: string | undefined;
  return {
    install() {
      originalFetch = globalThis.fetch;
      originalClientId = process.env.GOOGLE_CLIENT_ID;
      originalClientSecret = process.env.GOOGLE_CLIENT_SECRET;
      process.env.GOOGLE_CLIENT_ID = "fixture-google-client";
      process.env.GOOGLE_CLIENT_SECRET = "fixture-google-secret";
      globalThis.fetch = (async (input, init) => {
        const url = String(input);
        if (url === "https://oauth2.googleapis.com/token") {
          const body = new URLSearchParams(String(init?.body || ""));
          const code = body.get("code") || "";
          const profile = codes.get(code);
          if (!profile) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
          const accessToken = `fixture_access_${randomUUID()}`;
          accessTokens.set(accessToken, profile);
          return new Response(JSON.stringify({ access_token: accessToken }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
          const authorization = new Headers(init?.headers).get("authorization") || "";
          const profile = accessTokens.get(authorization.replace(/^Bearer /, ""));
          return new Response(JSON.stringify(profile || { error: "invalid_token" }), { status: profile ? 200 : 401, headers: { "Content-Type": "application/json" } });
        }
        if (url.startsWith("https://oauth2.googleapis.com/tokeninfo?")) {
          const token = new URL(url).searchParams.get("id_token")!;
          const claims = profiles.get(token);
          return new Response(
            JSON.stringify(claims || { error: "invalid_token" }),
            {
              status: claims ? 200 : 400,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;
    },
    issue(profile: Record<string, unknown>) {
      const token = `provider_fixture_${randomUUID()}`;
      profiles.set(token, {
        aud: "fixture-google-client",
        iss: "https://accounts.google.com",
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...profile,
      });
      return token;
    },
    issueCode(profile: Record<string, unknown>) {
      const code = `provider_code_${randomUUID()}`;
      codes.set(code, profile);
      return code;
    },
    restore() {
      globalThis.fetch = originalFetch;
      if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = originalClientId;
      if (originalClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = originalClientSecret;
      profiles.clear();
      codes.clear();
      accessTokens.clear();
    },
  };
}
