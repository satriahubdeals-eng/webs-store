import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';
import { uploadProof } from '../../middlewares/upload.js';
import { generateCode } from '../../utils/crypto.js';

const router = Router();

// Rating & Ulasan (Hanya pembeli asli & status COMPLETED)
router.post('/reviews', requireAuth, async (req, res) => {
  try {
    const { orderId, productRating, storeRating, comment } = req.body;
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.buyerId !== req.user.id) throw new Error('Pesanan tidak valid.');
    if (order.status !== 'COMPLETED') throw new Error('Ulasan hanya dapat diberikan setelah pesanan selesai.');

    const pRating = Math.min(5, Math.max(1, parseInt(productRating, 10)));
    const sRating = order.storeId ? Math.min(5, Math.max(1, parseInt(storeRating || pRating, 10))) : null;

    const review = await prisma.review.create({
      data: {
        orderId: order.id,
        buyerId: req.user.id,
        productId: order.productId,
        storeId: order.storeId,
        productRating: pRating,
        storeRating: sRating,
        comment: comment?.trim() || null
      }
    });

    // Recalculate rating rata-rata produk
    const pAgg = await prisma.review.aggregate({
      where: { productId: order.productId },
      _avg: { productRating: true }
    });
    await prisma.product.update({
      where: { id: order.productId },
      data: { ratingAvg: Number(pAgg._avg.productRating || 0).toFixed(2) }
    });

    if (order.storeId) {
      const sAgg = await prisma.review.aggregate({
        where: { storeId: order.storeId },
        _avg: { storeRating: true },
        _count: { id: true }
      });
      await prisma.store.update({
        where: { id: order.storeId },
        data: { ratingAvg: Number(sAgg._avg.storeRating || 0).toFixed(2), totalReviews: sAgg._count.id }
      });
    }

    res.status(201).json({ message: 'Terima kasih atas ulasanmu!', review });
  } catch (err) {
    res.status(400).json({ error: err.code === 'P2002' ? 'Kamu sudah mengulas pesanan ini.' : err.message });
  }
});

// Komplain ke Admin (dengan bukti opsional)
router.post('/complaints', requireAuth, uploadProof.single('proof'), async (req, res) => {
  try {
    const { orderId, category, subject, description } = req.body;
    if (!subject || !description) throw new Error('Judul dan kronologi komplain wajib diisi.');

    let targetStoreId = null;
    if (orderId) {
      const ord = await prisma.order.findUnique({ where: { id: orderId } });
      targetStoreId = ord?.storeId || null;
    }

    const complaint = await prisma.complaint.create({
      data: {
        ticketCode: generateCode('TKT', 6),
        orderId: orderId || null,
        reporterId: req.user.id,
        targetStoreId,
        category: category || 'ORDER_ISSUE',
        subject: subject.trim(),
        description: description.trim(),
        proofUrls: req.file ? [`/uploads/${req.file.filename}`] : []
      }
    });

    res.status(201).json({ message: `Tiket komplain #${complaint.ticketCode} berhasil dikirim ke Admin.`, complaint });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/complaints/my', requireAuth, async (req, res) => {
  const items = await prisma.complaint.findMany({
    where: { reporterId: req.user.id },
    orderBy: { createdAt: 'desc' },
    take: 20
  });
  res.json({ items });
});

export default router;
