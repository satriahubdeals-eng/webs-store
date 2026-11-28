import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateVoucher } from './voucher.service.js';

const router = Router();

router.post('/validate', requireAuth, async (req, res) => {
  try {
    const result = await validateVoucher({
      code: req.body.code,
      userId: req.user.id,
      subtotal: Number(req.body.subtotal || 0)
    });
    res.json({ valid: true, discount: result.discount, code: result.voucher.code });
  } catch (err) {
    res.status(400).json({ valid: false, error: err.message });
  }
});

router.get('/admin', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const vouchers = await prisma.voucher.findMany({ orderBy: { createdAt: 'desc' } });
  res.json({ vouchers });
});

router.post('/admin', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    const { code, type, value, maxDiscount, minPurchase, quota, expiresAt } = req.body;
    const v = await prisma.voucher.create({
      data: {
        code: String(code).trim().toUpperCase(),
        type: type === 'PERCENT' ? 'PERCENT' : 'FIXED',
        value: Number(value),
        maxDiscount: maxDiscount ? Number(maxDiscount) : null,
        minPurchase: Number(minPurchase || 0),
        quota: parseInt(quota, 10) || 100,
        expiresAt: new Date(expiresAt)
      }
    });
    res.status(201).json({ message: 'Voucher dibuat.', voucher: v });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
