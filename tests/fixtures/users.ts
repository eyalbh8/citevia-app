import type { VerifiedIdentity } from '@citevia/core';
if (process.env.NODE_ENV !== 'test')
  throw new Error('Test fixtures cannot be used by the application.');
const managerEmails: Record<string, string> = {
  admin: 'Eyal@citevia.io',
  admin2: 'gaby@citevia.io',
};

export function testIdentity(subject: string): VerifiedIdentity {
  return {
    provider: 'descope',
    subject,
    externalUserId: subject,
    email: managerEmails[subject] ?? `${subject}@test.example`,
    emailVerified: true,
    name: subject,
    lastName: null,
  };
}
