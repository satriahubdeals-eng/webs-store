import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth } from '../../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

async function getAccessibleRoom(roomId, userId) {
  return prisma.chatRoom.findFirst({
    where: {
      id: roomId,
      OR: [
        { buyerId: userId },
        { store: { ownerId: userId } }
      ]
    },
    include: {
      buyer: { select: { id: true, username: true } },
      store: {
        select: {
          id: true,
          name: true,
          slug: true,
          ownerId: true
        }
      }
    }
  });
}

// Daftar ruang chat milik pembeli atau penjual
router.get('/rooms', async (req, res, next) => {
  try {
    const rooms = await prisma.chatRoom.findMany({
      where: {
        OR: [
          { buyerId: req.user.id },
          { store: { ownerId: req.user.id } }
        ]
      },
      include: {
        buyer: { select: { id: true, username: true } },
        store: {
          select: {
            id: true,
            name: true,
            slug: true,
            ownerId: true
          }
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            content: true,
            senderType: true,
            createdAt: true
          }
        }
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 100
    });

    res.json({ rooms });
  } catch (err) {
    next(err);
  }
});

// Membuat atau membuka ruang chat berdasarkan produk
router.post('/rooms', async (req, res, next) => {
  try {
    const productId = String(req.body.productId || '').trim();

    if (!productId) {
      return res.status(400).json({ error: 'Produk wajib dipilih.' });
    }

    const product = await prisma.product.findFirst({
      where: { id: productId, status: 'ACTIVE' },
      include: {
        store: {
          select: {
            id: true,
            name: true,
            ownerId: true,
            status: true
          }
        }
      }
    });

    if (!product || !product.store) {
      return res.status(404).json({
        error: 'Produk atau toko tidak ditemukan.'
      });
    }

    if (product.store.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'Toko sedang tidak aktif.'
      });
    }

    if (product.store.ownerId === req.user.id) {
      return res.status(400).json({
        error: 'Kamu tidak dapat memulai chat dengan toko sendiri.'
      });
    }

    const room = await prisma.chatRoom.upsert({
      where: {
        buyerId_storeId: {
          buyerId: req.user.id,
          storeId: product.store.id
        }
      },
      create: {
        buyerId: req.user.id,
        storeId: product.store.id
      },
      update: {},
      include: {
        buyer: { select: { id: true, username: true } },
        store: { select: { id: true, name: true, slug: true } }
      }
    });

    res.status(201).json({
      room,
      product: {
        id: product.id,
        name: product.name,
        priceUser: product.priceUser,
        thumbnailUrl: product.thumbnailUrl
      }
    });
  } catch (err) {
    next(err);
  }
});

// Mengambil pesan dalam ruang chat
router.get('/rooms/:id/messages', async (req, res, next) => {
  try {
    const room = await getAccessibleRoom(req.params.id, req.user.id);

    if (!room) {
      return res.status(404).json({ error: 'Ruang chat tidak ditemukan.' });
    }

    const messages = await prisma.chatMessage.findMany({
      where: { roomId: room.id },
      include: {
        sender: {
          select: { id: true, username: true }
        }
      },
      orderBy: { createdAt: 'asc' },
      take: 200
    });

    await prisma.chatMessage.updateMany({
      where: {
        roomId: room.id,
        senderId: { not: req.user.id },
        isRead: false
      },
      data: { isRead: true }
    });

    res.json({ room, messages });
  } catch (err) {
    next(err);
  }
});

// Mengirim pesan
router.post('/rooms/:id/messages', async (req, res, next) => {
  try {
    const room = await getAccessibleRoom(req.params.id, req.user.id);

    if (!room) {
      return res.status(404).json({ error: 'Ruang chat tidak ditemukan.' });
    }

    const content = String(req.body.content || '').trim();

    if (!content) {
      return res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
    }

    if (content.length > 5000) {
      return res.status(400).json({
        error: 'Pesan maksimal 5.000 karakter.'
      });
    }

    const isBuyer = room.buyerId === req.user.id;

    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.chatMessage.create({
        data: {
          roomId: room.id,
          senderId: req.user.id,
          senderType: isBuyer ? 'USER' : 'SELLER',
          content
        },
        include: {
          sender: {
            select: { id: true, username: true }
          }
        }
      });

      await tx.chatRoom.update({
        where: { id: room.id },
        data: {
          lastMessageAt: new Date(),
          needsSeller: isBuyer
        }
      });

      return created;
    });

    // AI seller reply hanya dijalankan dari mekanisme Socket.IO server
    // yang sudah tersedia di server.js.

    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
});

export default router;
