import { getSetting } from './settings.js';

export async function sendWhatsAppWebhook({ event, phone, title = '', message, data = {} }) {
  try {
    const cfg = await getSetting('wa_webhook_config', {});
    const enabled = cfg?.enabled ?? Boolean(process.env.WA_WEBHOOK_URL);
    const url = cfg?.url || process.env.WA_WEBHOOK_URL;
    const token = cfg?.token || process.env.WA_WEBHOOK_TOKEN || '';

    if (!enabled || !url || !phone) {
      return { sent: false, reason: 'Webhook WA belum aktif atau nomor kosong.' };
    }

    const cleanPhone = String(phone).replace(/[^0-9]/g, '');
    const normalizedPhone = cleanPhone.startsWith('0') ? '62' + cleanPhone.slice(1) : cleanPhone;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}`, 'X-Lapakin-Token': token } : {})
      },
      body: JSON.stringify({
        brand: 'LAPAKIN',
        event, // OTP_RESET_PASSWORD | ORDER_INVOICE | ORDER_UPDATE | DEPOSIT_SUCCESS | TEST_PING
        phone: normalizedPhone,
        title,
        message,
        data,
        timestamp: new Date().toISOString()
      }),
      signal: AbortSignal.timeout(8000)
    });

    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}
