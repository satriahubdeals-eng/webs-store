import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';
import { uploadProof } from '../../middlewares/upload.js';
import { placeBid } from './auction.service.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  const auctions = await prisma.auction.findMany({
    where: { status: { in: ['LIVE', 'ENDED'] } },
    include: {
      store: { select: { id: true, name: true, isVerified: true } },
      highestBidder: { select: { username: true } },
      _count: { select: { bids: true } }
    },
    orderBy: [{ status: 'asc' }, { endTime: 'asc' }],
    take: 30
  });
  res.json({ auctions });
});

router.post('/', requireAuth, uploadProof.single('image'), async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (!store || store.status !== 'ACTIVE') throw new Error('Hanya toko aktif yang dapat membuka lelang.');

    const { title, description, startPrice, bidIncrement, durationMinutes, autoExtendSeconds } = req.body;
    const mins = Math.max(5, parseInt(durationMinutes, 10) || 60);
    const now = new Date();
    const auction = await prisma.auction.create({
      data: {
        storeId: store.id,
        title: title.trim(),
        description: description.trim(),
        imageUrl: req.file ? `/uploads/${req.file.filename}` : null,
        startPrice: Number(startPrice),
        currentPrice: Number(startPrice),
        bidIncrement: Math.max(1000, Number(bidIncrement || 5000)),
        status: 'LIVE',
        startTime: now,
        endTime: new Date(now.getTime() + mins * 60 * 1000),
        autoExtendSeconds: parseInt(autoExtendSeconds, 10) || 60
      }
    });
    res.status(201).json({ message: 'Lelang resmi dibuka!', auction });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/:id/bid', requireAuth, async (req, res) => {
  try {
    const updated = await placeBid({
      auctionId: req.params.id,
      bidderId: req.user.id,
      amount: req.body.amount
    });
    res.json({ message: 'Bid berhasil dipasang!', auction: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
