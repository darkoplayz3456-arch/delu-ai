/**
 * Connectors verification (task 2-c) — exercises the PURE helpers in
 * src/lib/connectors.ts without touching the database or the network:
 *   1. provider scope lists + authorize URL builder (fake origin + fake env)
 *   2. encrypt/decrypt AES-256-GCM roundtrip + tamper detection
 *   3. plugin → connector provider mapping (the zero-secrets path)
 *
 * Run: bun --preload ./scripts/bun-preload.ts scripts/connectors-verify.ts
 */
import {
  PROVIDERS,
  buildAuthorizeUrl,
  connectorProviderForPlugin,
  connectorTokenField,
  decryptToken,
  encryptToken,
} from '../src/lib/connectors';

// Fake deployment credentials so the authorize URLs carry a visible client id.
process.env.GOOGLE_CLIENT_ID = 'fake-google-client-id.apps.googleusercontent.com';
process.env.GITHUB_CLIENT_ID = 'fake-github-client-id';

const FAKE_ORIGIN = 'https://k-k-cloud.example.com';
const FAKE_STATE = 'deadbeefcafebabe0123456789abcdef';

console.log('=== 1. Provider scope lists + authorize URLs ===\n');

for (const provider of ['google', 'github'] as const) {
  const meta = PROVIDERS[provider];
  console.log(`[${meta.label}]`);
  console.log(`  authorize : ${meta.authorizeUrl}`);
  console.log(`  token     : ${meta.tokenUrl}`);
  console.log(`  userinfo  : ${meta.userinfoUrl}`);
  console.log(`  scopes    : ${meta.scopes.join(' ')}`);
  if (meta.extraAuthorizeParams) {
    console.log(`  extra     : ${JSON.stringify(meta.extraAuthorizeParams)}`);
  }
  const url = new URL(buildAuthorizeUrl(provider, FAKE_ORIGIN, FAKE_STATE));
  console.log(`  built URL : ${url.origin}${url.pathname}`);
  console.log(`    redirect_uri = ${url.searchParams.get('redirect_uri')}`);
  console.log(`    scope        = ${url.searchParams.get('scope')}`);
  console.log(`    state        = ${url.searchParams.get('state')}`);
  const redirectOk = url.searchParams.get('redirect_uri') === `${FAKE_ORIGIN}/api/connectors/${provider}/callback`;
  console.log(`    callback path correct: ${redirectOk ? 'YES' : 'NO'}`);
  console.log('');
}

console.log('=== 2. AES-256-GCM encrypt/decrypt roundtrip (ENCRYPTION_SECRET) ===\n');

const secretToken = 'ya29.fake-access-token-abc123-DO-NOT-LOG';
const enc = encryptToken(secretToken);
console.log(`  ciphertext prefix : ${enc.slice(0, 14)}… (length ${enc.length})`);
console.log(`  ciphertext random : ${!enc.includes(secretToken)}`);
const dec = decryptToken(enc);
console.log(`  roundtrip ok      : ${dec === secretToken}`);
const tampered = enc.slice(0, -4) + (enc.endsWith('AAAA') ? 'BBBB' : 'AAAA');
console.log(`  tamper → null     : ${decryptToken(tampered) === null}`);
console.log(`  garbage → null    : ${decryptToken('not-an-enc-blob') === null}`);
const enc2 = encryptToken(secretToken);
console.log(`  random IV per call: ${enc !== enc2}`);

console.log('\n=== 3. Plugin → connector provider mapping (zero-secrets path) ===\n');

const pluginIds = ['github', 'gmail', 'google_calendar', 'google_drive', 'google_sheets', 'slack'];
for (const id of pluginIds) {
  const provider = connectorProviderForPlugin(id);
  console.log(
    `  ${id.padEnd(16)} → ${(provider ?? '(pasted key only)').padEnd(10)} tokenField: ${
      provider ? connectorTokenField(provider) : '-'
    }`,
  );
}

console.log('\nConnectors verification complete.');
