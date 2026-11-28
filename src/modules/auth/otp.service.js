import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { prisma } from '../../config/database.js';
import { getSetting } from '../../utils/settings.js';
import { sendWhatsAppWebhook } from '../../utils/waWebhook.js';

export function generateOtpCode() {
  return String(crypto.randomInt(100000, 999999));
}

export async function dispatchOtp({ user, purpose = 'RESET_PASSWORD', preferredChannel = 'AUTO' }) {
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  await prisma.otpCode.create({
    data: { userId: user.id, code, channel: preferredChannel, purpose, expiresAt }
  });

  const waCfg = (await getSetting('wa_webhook_config', {})) || {};
  const otpFallbackCfg = (await getSetting('otp_fallback_config', { emailFallbackEnabled: true, smtpHost: '', smtpPort: 587, smtpUser: '', smtpPass: '', fromEmail: '' })) || {};

  let waResult = { sent: false };
  if ((preferredChannel === 'AUTO' || preferredChannel === 'WHATSAPP') && user.whatsapp) {
    waResult = await sendWhatsAppWebhook({
      event: 'OTP_CODE',
      purpose,
      phone: user.whatsapp,
      username: user.username,
      otp: code,
      expiresInMinutes: 5,
      title: 'Kode OTP LAPAKIN',
      message: `Kode OTP ${purpose} akun @${user.username} kamu adalah *${code}* (berlaku 5 menit).`
    });
  }

  if (waResult.sent) {
    return { deliveredVia: 'WHATSAPP', expiresAt, webhookPayload: { event: 'OTP_CODE', phone: user.whatsapp, otp: code } };
  }

  // Fallback otomatis ke Email jika WA gagal / tidak aktif
  if (otpFallbackCfg.emailFallbackEnabled !== false && user.email) {
    if (otpFallbackCfg.smtpHost && otpFallbackCfg.smtpUser && otpFallbackCfg.smtpPass) {
      const transporter = nodemailer.createTransport({
        host: otpFallbackCfg.smtpHost,
        port: Number(otpFallbackCfg.smtpPort || 587),
        secure: Number(otpFallbackCfg.smtpPort) === 465,
        auth: { user: otpFallbackCfg.smtpUser, pass: otpFallbackCfg.smtpPass }
      });
      await transporter.sendMail({
        from: otpFallbackCfg.fromEmail || otpFallbackCfg.smtpUser,
        to: user.email,
        subject: `Kode OTP LAPAKIN (${code})`,
        text: `Halo ${user.username}, kode OTP kamu adalah ${code}. Berlaku 5 menit.`
      });
    }
    return { deliveredVia: 'EMAIL', expiresAt, otpPreviewInDev: process.env.NODE_ENV !== 'production' ? code : undefined };
  }

  throw new Error(waCfg.enabled ? 'Gagal mengirim OTP via WhatsApp dan fallback Email belum dikonfigurasi.' : 'Webhook WhatsApp belum aktif & fallback Email tidak tersedia.');
}
