import { getSetting } from '../../utils/settings.js';

export async function processOkeConnectOrder({ orderCode, sku, target }) {
  const cfg = await getSetting('okeconnect_config', {});
  if (!cfg?.enabled || !cfg?.memberId || !cfg?.pin || !cfg?.password) {
    return {
      ok: false,
      message: 'Konfigurasi OkeConnect belum aktif di Panel Admin.'
    };
  }

  const baseUrl = (cfg.baseUrl || 'https://h2h.okeconnect.com/trx').replace(/\/$/, '');
  const params = new URLSearchParams({
    product: sku,
    dest: target,
    refID: orderCode,
    memberID: cfg.memberId,
    pin: cfg.pin,
    password: cfg.password
  });

  try {
    const res = await fetch(`${baseUrl}?${params.toString()}`, {
      method: 'GET',
      signal: AbortSignal.timeout(15000)
    });
    const rawText = await res.text();
    const upper = rawText.toUpperCase();
    const isFailed = upper.includes('GAGAL') || upper.includes('SALDO TIDAK CUKUP') || upper.includes('INVALID') || !res.ok;

    return {
      ok: !isFailed,
      raw: rawText,
      deliveryResult: `Status OkeConnect: ${isFailed ? 'GAGAL' : 'DIPROSES / SUKSES'}\nRef: ${orderCode}\nTujuan: ${target}\nRespon: ${rawText}`
    };
  } catch (err) {
    return { ok: false, message: `Koneksi OkeConnect error: ${err.message}` };
  }
}
