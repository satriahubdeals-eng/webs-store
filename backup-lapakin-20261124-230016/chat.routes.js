import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/messages', async (req, res) => {
  const peerUsername = String(req.query.peer || '').trim().toLowerCase();
  const productId = String(req.query.productId || '').trim();

  let replyProduct = null;
  if (productId) {
    replyProduct = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, price: true, category: true, store: { select: { name: true, slug: true } } }
    });
  }

  const where = peerUsername
    ? {
        OR: [
          { senderId: req.user.id, receiver: { username: peerUsername } },
          { receiverId: req.user.id, sender: { username: peerUsername } }
        ]
      }
    : { OR: [{ senderId: req.user.id }, { receiverId: req.user.id }] };

  const messages = await prisma.chatMessage.findMany({
    where,
    include: {
      sender: { select: { id: true, username: true, role: true } },
      receiver: { select: { id: true, username: true, role: true } }
    },
    orderBy: { createdAt: 'asc' },
    take: 100
  });

  res.json({ messages, replyProduct });
});

router.post('/messages', async (req, res) => {
  try {
    const { receiverUsername, content, replyProductId } = req.body;
    if (!receiverUsername || !content?.trim()) throw new Error('Penerima dan isi pesan wajib diisi.');
    const receiver = await prisma.user.findUnique({ where: { username: String(receiverUsername).trim().toLowerCase() } });
    if (!receiver) throw new Error('User tujuan chat tidak ditemukan.');

    const msg = await prisma.chatMessage.create({
      data: {
        senderId: req.user.id,
        receiverId: receiver.id,
        content: content.trim(),
        replyProductId: replyProductId || null
      },
      include: {
        sender: { select: { id: true, username: true } },
        receiver: { select: { id: true, username: true } }
      }
    });
    res.status(201).json({ message: msg });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
