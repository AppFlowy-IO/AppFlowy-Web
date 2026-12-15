import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const hash = (value) => createHash('sha256').update(value).digest('base64url');
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');

export function signer(path) {
  const key = createPrivateKey(readFileSync(path));
  const jwk = createPublicKey(key).export({ format: 'jwk' });

  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('Expected a P-256 signing key');

  const header = encode({ typ: 'dpop+jwt', alg: 'ES256', jwk });

  return {
    jwk,
    proof(method, origin, target, accessToken) {
      const separator = target.indexOf('?');
      const path = separator < 0 ? target : target.slice(0, separator);
      const query = separator < 0 ? '' : target.slice(separator + 1);
      const payload = encode({
        htm: method, htu: origin + path,
        iat: Math.floor(Date.now() / 1000), jti: randomUUID(),
        ath: hash(accessToken), qsh: hash(query),
      });
      const input = header + '.' + payload;
      const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });

      return input + '.' + signature.toString('base64url');
    },
  };
}
