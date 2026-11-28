import { prisma } from '../config/database.js';

export async function getSetting(key, fallback = null) {
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

export async function setSetting(key, value) {
  return prisma.platformSetting.upsert({
    where: { key },
    update: { value },
    create: { key, value }
  });
}

export async function getCasakuConfig() {
  const cfg = await getSetting('casaku_config', {});
  return {
    apiKey: cfg?.apiKey || process.env.CASAKU_API_KEY || '',
    webhookSecret: cfg?.webhookSecret || process.env.CASAKU_WEBHOOK_SECRET || '',
    baseUrl: cfg?.baseUrl || process.env.CASAKU_BASE_URL || 'https://api.casaku.id'
  };
}

export async function getWaWebhookConfig() {
  const cfg = await getSetting('wa_webhook_config', {});
  return {
    enabled: Boolean(cfg?.enabled && (cfg?.url || process.env.WA_WEBHOOK_URL)),
    url: cfg?.url || process.env.WA_WEBHOOK_URL || '',
    token: cfg?.token || process.env.WA_WEBHOOK_TOKEN || ''
  };
}
