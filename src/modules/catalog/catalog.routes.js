import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';
import { listCatalog } from './catalog.service.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const data = await listCatalog({
      q: req.query.q,
      categorySlug: req.query.category,
      orderType: req.query.type,
      sort: req.query.sort,
      memberLevel: req.user?.memberLevel || 'USER',
      userId: req.user?.id || null
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/wishlist/:productId', requireAuth, async (req, res) => {
  const { productId } = req.params;
  const existing = await prisma.wishlist.findUnique({
    where: { userId_productId: { userId: req.user.id, productId } }
  });
  if (existing) {
    await prisma.wishlist.delete({ where: { id: existing.id } });
    return res.json({ wishlisted: false });
  }
  await prisma.wishlist.create({ data: { userId: req.user.id, productId } });
  res.json({ wishlisted: true });
});

export default router;
