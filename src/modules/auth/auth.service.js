import argon2 from 'argon2';
import speakeasy from 'speakeasy';
import { prisma } from '../../config/database.js';
import { generateReferralCode } from '../../utils/crypto.js';
import { signToken } from '../../middlewares/auth.js';

export async function registerUser({ name, username, email, phone, password, referralCode, ip, userAgent }) {
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email: email.toLowerCase() }, { username: username.toLowerCase() }] }
  });
  if (existing) {
    throw new Error('Email atau username sudah terdaftar.');
  }

  let referredById = null;
  if (referralCode) {
    const referrer = await prisma.user.findUnique({ where: { referralCode: referralCode.toUpperCase() } });
    if (referrer && referrer.status === 'ACTIVE') {
      referredById = referrer.id;
    }
  }

  const passwordHash = await argon2.hash(password);
  const myRefCode = generateReferralCode(username);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name,
        username: username.toLowerCase(),
        email: email.toLowerCase(),
        phone: phone || null,
        passwordHash,
        referralCode: myRefCode,
        referredById,
        lastLoginAt: new Date(),
        lastLoginIp: ip,
        wallet: { create: { balance: 0, frozenBalance: 0 } }
      },
      include: { wallet: true }
    });

    await tx.activityLog.create({
      data: {
        userId: created.id,
        action: 'REGISTER_SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: { referredById }
      }
    });

    return created;
  });

  const token = signToken(user);
  return { user, token };
}

export async function loginUser({ identifier, password, totpCode, ip, userAgent }) {
  const user = await prisma.user.findFirst({
    where: {
      OR: [{ email: identifier.toLowerCase() }, { username: identifier.toLowerCase() }]
    },
    include: { wallet: true }
  });

  if (!user) throw new Error('Email/username atau password salah.');
  if (user.status !== 'ACTIVE') throw new Error(`Akun kamu sedang berstatus ${user.status}. Hubungi Admin.`);

  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    await prisma.activityLog.create({
      data: { userId: user.id, action: 'LOGIN_FAILED', ipAddress: ip, userAgent }
    });
    throw new Error('Email/username atau password salah.');
  }

  if (user.isTwoFactorEnabled) {
    if (!totpCode) {
      return { require2FA: true };
    }
    const verified = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token: totpCode,
      window: 1
    });
    if (!verified) throw new Error('Kode 2FA tidak valid atau kedaluwarsa.');
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), lastLoginIp: ip }
  });

  await prisma.activityLog.create({
    data: { userId: user.id, action: 'LOGIN_SUCCESS', ipAddress: ip, userAgent }
  });

  const token = signToken(user);
  return { user, token, require2FA: false };
}

export async function setup2FA(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const secret = speakeasy.generateSecret({ name: `LAPAKIN (${user.username})` });
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecret: secret.base32 }
  });
  return { secret: secret.base32, otpauthUrl: secret.otpauth_url };
}

export async function enable2FA(userId, totpCode) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.twoFactorSecret) throw new Error('Silakan generate secret 2FA terlebih dahulu.');
  const verified = speakeasy.totp.verify({
    secret: user.twoFactorSecret,
    encoding: 'base32',
    token: totpCode,
    window: 1
  });
  if (!verified) throw new Error('Kode 2FA salah.');

  await prisma.user.update({
    where: { id: userId },
    data: { isTwoFactorEnabled: true }
  });
  await prisma.activityLog.create({ data: { userId, action: '2FA_ENABLED' } });
  return true;
}
