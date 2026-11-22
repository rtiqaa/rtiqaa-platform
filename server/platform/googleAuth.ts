import crypto from 'crypto';

export interface GoogleProfile {
  sub: string;
  email: string;
  email_verified: boolean;
  name: string;
  picture?: string;
  given_name?: string;
  family_name?: string;
}

export function getGoogleOAuthCredentials(): { clientId: string; clientSecret: string; isConfigured: boolean } {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || process.env.CLIENT_SECRET || '';
  return {
    clientId: clientId.trim(),
    clientSecret: clientSecret.trim(),
    isConfigured: clientId.trim().length > 0 && clientSecret.trim().length > 0,
  };
}

// OAuth state is opaque and persisted server-side by the identity repository.
// The flow id only selects the host-only binding cookie; the random component
// and database hash provide the security boundary.
export function generateOAuthState(): { state: string; flowId: string } {
  const flowId = crypto.randomBytes(16).toString('hex');
  return { state: `${flowId}.${crypto.randomBytes(32).toString('hex')}`, flowId };
}

export function parseOAuthStateFlowId(state?: string): string | undefined {
  if (!state || !/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(state)) return undefined;
  return state.slice(0, 32);
}

export function oauthStateMatchesCookie(state: string, cookieValue?: string): boolean {
  if (!cookieValue) return false;
  const stateBytes = Buffer.from(state);
  const cookieBytes = Buffer.from(cookieValue);
  return stateBytes.length === cookieBytes.length && crypto.timingSafeEqual(stateBytes, cookieBytes);
}

// Build Google OAuth authorization URL
export function buildGoogleAuthUrl(redirectUri: string, state: string): { url: string; clientId: string } {
  const { clientId } = getGoogleOAuthCredentials();
  const effectiveClientId = clientId || 'mock-google-client-id.apps.googleusercontent.com';

  const params = new URLSearchParams({
    client_id: effectiveClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account',
    state,
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    clientId: effectiveClientId,
  };
}

// Exchange authorization code for Google user profile
export async function exchangeGoogleCodeForProfile(
  code: string,
  redirectUri: string
): Promise<{ success: boolean; profile?: GoogleProfile; error?: string }> {
  const { clientId, clientSecret, isConfigured } = getGoogleOAuthCredentials();

  // 1. In test environment or if mock testing code
  if (process.env.NODE_ENV === 'test' && code.startsWith('test_google_code_')) {
    if (code.includes('invalid')) {
      return { success: false, error: 'INVALID_GOOGLE_CODE' };
    }
    const email = code.includes('new_user') ? 'google.newuser@example.com' : 'admin@horizon.edu.sa';
    return {
      success: true,
      profile: {
        sub: `google_sub_${code.replace(/[^a-zA-Z0-9]/g, '_')}`,
        email,
        email_verified: true,
        name: 'Google Verified User',
        picture: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=128',
      },
    };
  }

  if (code.startsWith('test_google_code_')) return { success: false, error: 'INVALID_GOOGLE_CODE' };

  if (!isConfigured) {
    return {
      success: false,
      error: 'GOOGLE_OAUTH_NOT_CONFIGURED: CLIENT_ID and CLIENT_SECRET environment variables are required for production Google Sign-In.',
    };
  }

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenResponse.ok) {
      return { success: false, error: 'GOOGLE_TOKEN_EXCHANGE_FAILED' };
    }

    const tokenData = (await tokenResponse.json()) as { access_token?: string; id_token?: string };
    if (!tokenData.access_token) {
      return { success: false, error: 'No access_token returned by Google' };
    }

    // Fetch verified profile from Google UserInfo
    const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userInfoResponse.ok) {
      return { success: false, error: 'Failed to fetch Google user profile' };
    }

    const profile = (await userInfoResponse.json()) as GoogleProfile;
    if (!profile.sub || !profile.email || profile.email_verified !== true) {
      return { success: false, error: 'Incomplete Google profile received' };
    }

    return { success: true, profile };
  } catch (err: unknown) {
    return { success: false, error: 'GOOGLE_AUTH_UNAVAILABLE' };
  }
}

// Verify Google ID Token (e.g. from Google One Tap / Google Button Credential)
export async function verifyGoogleIdToken(idToken: string): Promise<{ success: boolean; profile?: GoogleProfile; error?: string }> {
  if (!idToken || typeof idToken !== 'string') {
    return { success: false, error: 'ID_TOKEN_REQUIRED' };
  }

  if (process.env.NODE_ENV === 'test' && idToken.startsWith('test_google_id_token_')) {
    if (idToken.includes('invalid')) {
      return { success: false, error: 'INVALID_ID_TOKEN' };
    }
    return {
      success: true,
      profile: {
        sub: 'google_sub_1234567890',
        email: 'google.student@horizon.edu.sa',
        email_verified: true,
        name: 'سلطان القحطاني',
        picture: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=128',
      },
    };
  }

  if (idToken.startsWith('test_google_id_token_')) return { success: false, error: 'INVALID_ID_TOKEN' };
  const { clientId } = getGoogleOAuthCredentials();
  if (!clientId) return { success: false, error: 'GOOGLE_OAUTH_NOT_CONFIGURED' };

  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!res.ok) {
      return { success: false, error: 'INVALID_GOOGLE_ID_TOKEN' };
    }

    const data = (await res.json()) as {
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
      aud?: string;
      iss?: string;
      exp?: string | number;
    };

    if (data.aud !== clientId) {
      return { success: false, error: 'ID_TOKEN_AUDIENCE_MISMATCH' };
    }

    if (!['accounts.google.com', 'https://accounts.google.com'].includes(data.iss || '') || !Number.isFinite(Number(data.exp)) || Number(data.exp) <= Date.now() / 1000) {
      return { success: false, error: 'INVALID_GOOGLE_TOKEN_CLAIMS' };
    }

    if (!data.sub || !data.email) {
      return { success: false, error: 'INCOMPLETE_GOOGLE_TOKEN_DATA' };
    }

    const isVerified = data.email_verified === true || data.email_verified === 'true';

    if (!isVerified) return { success: false, error: 'GOOGLE_EMAIL_NOT_VERIFIED' };

    return {
      success: true,
      profile: {
        sub: data.sub,
        email: data.email,
        email_verified: isVerified,
        name: data.name || data.email.split('@')[0],
        picture: data.picture,
      },
    };
  } catch (err: unknown) {
    return { success: false, error: 'GOOGLE_AUTH_UNAVAILABLE' };
  }
}
