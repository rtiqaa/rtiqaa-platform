import type { Organization, User } from './types.ts';
import { credentialStatusOf, type CredentialStatus } from './credentialStatus.ts';
import { identity } from './identity/index.ts';
import { emailService, type AccountSetupEmailParams } from './emailService.ts';
import { generateSecureToken, hashOtp, tokenLookupHash } from './security.ts';

const ACCOUNT_SETUP_VALIDITY_MINUTES = 10_080;

export type AccountSetupDelivery = 'SENT' | 'FAILED' | 'NOT_REQUIRED';

export type AccountCredentialSetupResult = {
  credentialStatus: CredentialStatus;
  delivery: AccountSetupDelivery;
};

export type AccountCredentialSetupDependencies = {
  generateToken?: () => string;
  sendEmail?: (params: AccountSetupEmailParams) => Promise<{ success: boolean; error?: string }>;
};

export async function issueAccountCredentialSetup(
  input: {
    user: Pick<User, 'id' | 'email' | 'fullName' | 'passwordHash' | 'googleId' | 'phone' | 'phoneVerified' | 'authProviders'>;
    organization?: Pick<Organization, 'name' | 'slug'>;
  },
  dependencies: AccountCredentialSetupDependencies = {},
): Promise<AccountCredentialSetupResult> {
  const credentialStatus = credentialStatusOf(input.user);
  if (credentialStatus === 'READY') {
    return { credentialStatus, delivery: 'NOT_REQUIRED' };
  }

  try {
    const setupToken = dependencies.generateToken?.() ?? generateSecureToken(32);
    await identity.createPasswordResetToken(
      input.user.id,
      input.user.email,
      hashOtp(setupToken),
      ACCOUNT_SETUP_VALIDITY_MINUTES,
      tokenLookupHash(setupToken),
    );
    const sendEmail = dependencies.sendEmail ?? ((params: AccountSetupEmailParams) => emailService.sendAccountSetupEmail(params));
    const delivery = await sendEmail({
      to: input.user.email,
      recipientName: input.user.fullName,
      setupToken,
      tenantSlug: input.organization?.slug,
      orgName: input.organization?.name,
    });
    return { credentialStatus, delivery: delivery.success ? 'SENT' : 'FAILED' };
  } catch {
    return { credentialStatus, delivery: 'FAILED' };
  }
}
