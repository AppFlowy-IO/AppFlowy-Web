import { signer } from './proof.mjs';

// The Gateway needs only the public coordinates. Never emit a private key.
const { jwk } = signer(process.env.APPFLOWY_WEB_BFF_SIGNING_KEY_FILE);

console.log(JSON.stringify([{ client: 'web', jwk }]));
