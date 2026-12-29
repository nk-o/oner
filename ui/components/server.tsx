// The server this page came from knows the key the page came with, also after a restart on the same port.
// The page tells and believes a server only with a proof made with that key.
const secret = document.querySelector<HTMLMetaElement>('meta[name=server-key]')?.content;
const bytes = (text: string) => new TextEncoder().encode(text);
// Oner Cloud leaves the placeholder: its address proves itself.
const key = secret && !secret.startsWith('__') ? crypto.subtle.importKey('raw', bytes(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']) : undefined;

export async function proven(signal?: AbortSignal | null) {
  if (!key) return;
  const nonce = crypto.randomUUID();
  const {proof} = await (await fetch('/api/proof?nonce=' + nonce, {signal: signal ?? AbortSignal.timeout(20_000)})).json();
  const own = new Uint8Array(await crypto.subtle.sign('HMAC', await key, bytes(nonce)));
  if (proof !== [...own].map(byte => byte.toString(16).padStart(2, '0')).join('')) throw new Error('Oner isn’t answering. Check that it is running.');
}

/** An answer of the page's own server. A read gives nothing away, so it does not wait for the proof first. */
export async function read(url: string | URL, init?: RequestInit) {
  const [response] = await Promise.all([fetch(url, init), proven(init?.signal)]);
  return response;
}
