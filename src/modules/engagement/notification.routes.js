import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 30
    }),
    prisma.notification.count({ where: { userId: req.user.id, isRead: false } })
  ]);
  res.json({ items, unreadCount });
});

router.post('/read-all', requireAuth, async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user.id, isRead: false },
    data: { isRead: true }
  });
  res.json({ ok: true });
});

export default router;
