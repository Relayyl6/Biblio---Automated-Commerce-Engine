import crypto from 'node:crypto';

/**
 * Verifies an HMAC-SHA256 webhook signature using constant-time comparison.
 * Fails closed whenever the secret is missing (unless explicit local dev override is enabled)
 * or whenever the signature does not match.
 */
export function verifyHmacSha256Signature(
  secret: string | undefined,
  signature: string | undefined,
  payload: unknown,
): boolean {
  if (!secret) {
    return (
      process.env.NODE_ENV !== 'production' &&
      process.env.ALLOW_UNSIGNED_DEV_WEBHOOKS === 'true'
    );
  }
  if (!signature) return false;

  try {
    const rawBody =
      Buffer.isBuffer(payload)
        ? payload
        : typeof payload === 'string'
          ? payload
          : JSON.stringify(payload ?? {});
    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex');
    const cleanSig = signature.replace(/^sha256=/i, '').trim();
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(cleanSig, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
