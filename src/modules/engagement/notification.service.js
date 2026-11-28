import { prisma } from '../../config/database.js';
import { getWaWebhookConfig } from '../../utils/settings.js';

let ioInstance = null;
export function setSocketIO(io) {
  ioInstance = io;
}

export async function createNotification({ userId, type = 'SYSTEM', title, message, linkUrl = null, sendWa = false }) {
  const notif = await prisma.notification.create({
    data: { userId, type, title, message, linkUrl }
  });

  if (ioInstance) {
    ioInstance.to(`user:${userId}`).emit('notification:new', notif);
  }

  if (sendWa) {
    const waCfg = await getWaWebhookConfig();
    if (waCfg.enabled) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
      if (user?.phone) {
        fetch(waCfg.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(waCfg.token ? { Authorization: `Bearer ${waCfg.token}` } : {})
          },
          body: JSON.stringify({ to: user.phone, title, message })
        }).then(() => {
          prisma.notification.update({ where: { id: notif.id }, data: { sentWhatsapp: true } }).catch(() => {});
        }).catch(() => {});
      }
    }
  }
  return notif;
}
