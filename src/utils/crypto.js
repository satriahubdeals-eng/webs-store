import crypto from 'crypto';

export function generateCode(prefix, length = 8) {
  const rand = crypto.randomBytes(length).toString('hex').toUpperCase().slice(0, length);
  return `${prefix}-${rand}`;
}

export function generateReferralCode(username) {
  const clean = username.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${clean}${rand}`;
}

export function verifyHmacSignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function formatIDR(amount) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0
  }).format(Number(amount || 0));
}
