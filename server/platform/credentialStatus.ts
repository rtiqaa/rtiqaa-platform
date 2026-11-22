import type { AuthProviderType } from './types.ts';

export type CredentialStatus = 'READY' | 'SETUP_REQUIRED';

export type CredentialIdentity = {
  passwordHash?: string;
  googleId?: string;
  phone?: string;
  phoneVerified?: boolean;
  authProviders?: readonly AuthProviderType[];
};

export function credentialStatusOf(user: CredentialIdentity): CredentialStatus {
  if (user.passwordHash) return 'READY';

  const providers = user.authProviders ?? [];
  if (user.googleId && providers.includes('google')) return 'READY';
  if (user.phone && user.phoneVerified === true && providers.includes('phone')) return 'READY';

  return 'SETUP_REQUIRED';
}
