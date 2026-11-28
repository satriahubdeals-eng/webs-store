import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { createOrder, releaseEscrow, updatePoOrderByAdmin } from './order.service.js';

const router = Router();

router.post('/', requireAuth, async (req, res) => {
  try {
    const order = await createOrder({
      buyer: req.user,
      productId: req.body.productId,
      variantId: req.body.variantId || null,
      quantity: req.body.quantity,
      targetData: req.body.targetData || {},
      voucherCode: req.body.voucherCode || null,
      ip: req.ip
    });
    res.status(201).json({ message: 'Pesanan berhasil dibuat!', order });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/my', requireAuth, async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { buyerId: req.user.id },
    include: {
      product: { select: { id: true, name: true, slug: true, thumbnailUrl: true, category: { select: { name: true } } } },
      store: { select: { id: true, name: true, slug: true } },
      review: { select: { id: true, productRating: true } },
      apiSubscription: true
    },
    orderBy: { createdAt: 'desc' },
    take: 50
  });
  res.json({ orders });
});

// Pembeli konfirmasi pesanan diterima -> cairkan escrow ke penjual
router.post('/:id/confirm', requireAuth, async (req, res) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order || order.buyerId !== req.user.id) return res.status(403).json({ error: 'Akses ditolak.' });
    const updated = await releaseEscrow(order.id, 'BUYER');
    res.json({ message: 'Pesanan dikonfirmasi & dana diteruskan ke penjual.', order: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.patch('/admin/po/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    const updated = await updatePoOrderByAdmin({
      orderId: req.params.id,
      adminId: req.user.id,
      status: req.body.status,
      deliveryResult: req.body.deliveryResult,
      adminNote: req.body.adminNote,
      ip: req.ip
    });
    res.json({ message: 'Status pesanan PO diperbarui.', order: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
