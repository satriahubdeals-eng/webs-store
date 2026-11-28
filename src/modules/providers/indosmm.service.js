import { getSetting } from '../../utils/settings.js';

export async function processIndoSmmOrder({ serviceId, target, quantity }) {
  const cfg = await getSetting('indosmm_config', {});
  if (!cfg?.enabled || !cfg?.apiKey) {
    return {
      ok: false,
      message: 'Konfigurasi IndoSMM belum aktif di Panel Admin.'
    };
  }

  const apiUrl = cfg.apiUrl || 'https://indosmm.id/api/v2';
  const body = new URLSearchParams({
    key: cfg.apiKey,
    action: 'add',
    service: String(serviceId),
    link: String(target),
    quantity: String(quantity || 100)
  });

  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json();
    if (!res.ok || data.error || !data.order) {
      return {
        ok: false,
        message: data.error || 'IndoSMM menolak pesanan.',
        raw: data
      };
    }

    return {
      ok: true,
      providerOrderId: String(data.order),
      deliveryResult: `Status IndoSMM: DIPROSES\nOrder ID Provider: #${data.order}\nTarget: ${target}\nJumlah: ${quantity}`
    };
  } catch (err) {
    return { ok: false, message: `Koneksi IndoSMM error: ${err.message}` };
  }
}
