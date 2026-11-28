import { Router } from 'express';
import crypto from 'crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { registerUser, loginUser, setup2FA, enable2FA } from './auth.service.js';
import { requireAuth } from '../../middlewares/auth.js';
import { authLimiter } from '../../middlewares/rateLimit.js';
import { sendWhatsAppWebhook } from '../../utils/waWebhook.js';

const router = Router();

const registerSchema = z.object({
  name: z.string().min(2).max(60),
  username: z.string().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/, 'Username hanya huruf, angka, dan underscore'),
  email: z.string().email(),
  phone: z.string().min(9, 'Nomor WhatsApp wajib diisi untuk keamanan & reset password'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
  referralCode: z.string().optional()
});

const loginSchema = z.object({
  identifier: z.string().min(3),
  password: z.string().min(1),
  totpCode: z.string().optional()
});

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: 7 * 24 * 60 * 60 * 1000
};

router.post('/register', authLimiter, async (req, res) => {
  try {
    const data = registerSchema.parse(req.body);
    const { user, token } = await registerUser({ ...data, ip: req.ip, userAgent: req.headers['user-agent'] });
    res.cookie('lapakin_token', token, cookieOptions);
    res.status(201).json({
      message: 'Registrasi berhasil!',
      user: { id: user.id, name: user.name, username: user.username, role: user.role, referralCode: user.referralCode }
    });
  } catch (err) {
    res.status(400).json({ error: err.errors?.[0]?.message || err.message });
  }
});

router.post('/login', authLimiter, async (req, res) => {
  try {
    const data = loginSchema.parse(req.body);
    const result = await loginUser({ ...data, ip: req.ip, userAgent: req.headers['user-agent'] });
    if (result.require2FA) {
      return res.status(200).json({ require2FA: true, message: 'Masukkan kode 2FA dari aplikasi Authenticator.' });
    }
    res.cookie('lapakin_token', result.token, cookieOptions);
    res.json({ message: 'Login berhasil!', user: { id: result.user.id, name: result.user.name, role: result.user.role } });
  } catch (err) {
    res.status(400).json({ error: err.errors?.[0]?.message || err.message });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('lapakin_token');
  res.json({ message: 'Berhasil keluar.' });
});

router.get('/me', requireAuth, async (req, res) => {
  const { passwordHash, twoFactorSecret, ...safeUser } = req.user;
  const logs = await prisma.activityLog.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
    take: 10
  });
  res.json({ user: safeUser, activityLogs: logs });
});

// Update Profil User (Nama & Nomor WhatsApp)
router.put('/profile', requireAuth, async (req, res) => {
  try {
    const { name, phone } = req.body;
    if (!name || name.trim().length < 2) throw new Error('Nama minimal 2 karakter.');
    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { name: name.trim(), phone: phone?.trim() || req.user.phone }
    });
    res.json({ message: 'Profil berhasil diperbarui.', user: { name: updated.name, phone: updated.phone } });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Request OTP Reset Password via WhatsApp Webhook
router.post('/forgot-password', authLimiter, async (req, res) => {
  try {
    const { identifier } = req.body; // Nomor WA / username / email
    if (!identifier?.trim()) throw new Error('Masukkan nomor WhatsApp atau username.');

    const clean = identifier.trim();
    const user = await prisma.user.findFirst({
      where: { OR: [{ phone: clean }, { username: clean.toLowerCase() }, { email: clean.toLowerCase() }] }
    });
    if (!user || !user.phone) {
      throw new Error('Akun tidak ditemukan atau belum memiliki nomor WhatsApp terdaftar.');
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');

    await prisma.passwordResetOtp.create({
      data: {
        userId: user.id,
        phone: user.phone,
        otpHash,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }
    });

    const wa = await sendWhatsAppWebhook({
      event: 'OTP_RESET_PASSWORD',
      phone: user.phone,
      title: 'Kode OTP Reset Password LAPAKIN',
      message: `*LAPAKIN SECURITY*\nKode OTP reset password kamu: *${otpCode}*\nBerlaku selama 10 menit. Jangan berikan kode ini kepada siapapun.`,
      data: { otp: otpCode, username: user.username, expiresInMinutes: 10 }
    });

    if (!wa.sent) {
      throw new Error(`Gagal mengirim OTP ke WhatsApp (${wa.reason}). Pastikan Webhook WA aktif di Panel Admin.`);
    }

    const masked = user.phone.slice(0, 4) + '****' + user.phone.slice(-3);
    res.json({ message: `Kode OTP 6 digit telah dikirim ke WhatsApp ${masked}.`, phone: user.phone });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Verifikasi OTP & Simpan Password Baru
router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const { phone, otp, newPassword } = req.body;
    if (!phone || !otp || !newPassword || newPassword.length < 6) {
      throw new Error('Nomor WA, kode OTP, dan password baru (min. 6 karakter) wajib diisi.');
    }

    const otpHash = crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
    const record = await prisma.passwordResetOtp.findFirst({
      where: { phone, otpHash, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' }
    });

    if (!record) throw new Error('Kode OTP salah atau sudah kedaluwarsa.');

    const passwordHash = await argon2.hash(newPassword);
    await prisma.$transaction([
      prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
      prisma.passwordResetOtp.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      prisma.activityLog.create({ data: { userId: record.userId, action: 'PASSWORD_RESET_WA', ipAddress: req.ip } })
    ]);

    res.json({ message: 'Password berhasil direset! Silakan login dengan password baru.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/2fa/setup', requireAuth, async (req, res) => {
  try { res.json(await setup2FA(req.user.id)); } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/2fa/enable', requireAuth, async (req, res) => {
  try { await enable2FA(req.user.id, req.body.totpCode); res.json({ message: '2FA aktif.' }); } catch (err) { res.status(400).json({ error: err.message }); }
});

export default router;
