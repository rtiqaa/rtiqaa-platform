import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyPostgresConnectionError } from '../src/db/postgres.ts';

describe('PostgreSQL TLS diagnostics', () => {
  it('classifies an untrusted/self-signed certificate without exposing certificate details', () => {
    const error = Object.assign(new Error('self signed certificate in certificate chain'), {
      code: 'SELF_SIGNED_CERT_IN_CHAIN',
    });

    assert.equal(classifyPostgresConnectionError(error), 'DATABASE_TLS_CA_UNTRUSTED');
  });

  it('classifies a certificate hostname mismatch without exposing the hostname', () => {
    const error = Object.assign(new Error("Hostname/IP does not match certificate's altnames"), {
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
      hostname: 'secret.database.example',
      cert: { subjectaltname: 'DNS:secret.database.example' },
    });

    assert.equal(classifyPostgresConnectionError(error), 'DATABASE_TLS_HOSTNAME_MISMATCH');
  });
});
