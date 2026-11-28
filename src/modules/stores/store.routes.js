import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { uploadProof } from '../../middlewares/upload.js';
import { getSetting } from '../../utils/settings.js';
import { mutateWalletAtomic } from '../wallet/wallet.service.js';
import { createNotification } from '../engagement/notification.service.js';

const router = Router();

function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Math.random().toString(36).slice(2, 6);
}

// Ambil status toko milik user + persentase fee efektif
router.get('/my', requireAuth, async (req, res) => {
  const [store, categories, globalFeeCfg] = await Promise.all([
    prisma.store.findUnique({
      where: { ownerId: req.user.id },
      include: {
        products: { include: { variants: true, category: true }, orderBy: { createdAt: 'desc' } },
        orders: {
          include: { buyer: { select: { name: true, username: true } }, product: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take: 30
        },
        withdrawals: { orderBy: { createdAt: 'desc' }, take: 20 }
      }
    }),
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
    getSetting('global_fee_percent', { percent: 5.0 })
  ]);

  res.json({
    store,
    categories,
    globalFeePercent: Number(globalFeeCfg?.percent ?? 5.0)
  });
});

// Daftar Open Reseller
router.post('/apply', requireAuth, async (req, res) => {
  try {
    const existing = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (existing) throw new Error('Kamu sudah mendaftar atau memiliki toko.');
    const { name, description } = req.body;
    if (!name || name.trim().length < 3) throw new Error('Nama toko minimal 3 karakter.');

    const store = await prisma.store.create({
      data: {
        ownerId: req.user.id,
        name: name.trim(),
        slug: slugify(name),
        description: description || '',
        status: req.user.role === 'ADMIN' ? 'ACTIVE' : 'PENDING',
        isVerified: req.user.role === 'ADMIN',
        openSchedule: { isOpen: true, hours: '08:00 - 22:00 WIB' }
      }
    });
    res.status(201).json({
      message: store.status === 'ACTIVE' ? 'Toko langsung aktif!' : 'Pengajuan Reseller terkirim. Menunggu persetujuan Admin.',
      store
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Update Profil Toko (Deskripsi, Jadwal, Banner)
router.put('/profile', requireAuth, uploadProof.single('banner'), async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (!store) throw new Error('Toko tidak ditemukan.');

    const data = {
      name: req.body.name?.trim() || store.name,
      description: req.body.description ?? store.description,
      openSchedule: {
        isOpen: req.body.isOpen === 'true' || req.body.isOpen === true,
        hours: req.body.hours || '08:00 - 22:00 WIB'
      }
    };
    if (req.file) data.bannerUrl = `/uploads/${req.file.filename}`;

    const updated = await prisma.store.update({ where: { id: store.id }, data });
    res.json({ message: 'Profil toko diperbarui.', store: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Tambah Produk Toko/Admin (WAJIB FOTO + MULTI-VARIAN)
router.post('/products', requireAuth, uploadProof.single('thumbnail'), async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (req.user.role !== 'ADMIN' && (!store || store.status !== 'ACTIVE')) {
      throw new Error('Toko kamu belum aktif / belum disetujui Admin.');
    }
    if (!req.file) throw new Error('Foto produk wajib diunggah (JPG/PNG/WEBP maks 2MB).');

    const { name, categoryId, description, orderType, inputLabel, providerCode, providerProductId } = req.body;
    let variants = [];
    try {
      variants = JSON.parse(req.body.variants || '[]');
    } catch {
      throw new Error('Format varian tidak valid.');
    }

    if (!name || !categoryId || !description) throw new Error('Nama, kategori, dan deskripsi wajib diisi.');
    if (!variants.length) throw new Error('Minimal tambahkan 1 varian produk (nama & harga).');

    const basePrice = Math.min(...variants.map((v) => Number(v.priceUser || 0)));
    if (basePrice <= 0) throw new Error('Harga varian harus lebih dari 0.');

    const product = await prisma.product.create({
      data: {
        storeId: store ? store.id : null,
        categoryId,
        name: name.trim(),
        slug: slugify(name),
        description: description.trim(),
        thumbnailUrl: `/uploads/${req.file.filename}`,
        orderType: orderType === 'PO_MANUAL' ? 'PO_MANUAL' : 'INSTANT',
        providerCode: providerCode || null,
        providerProductId: providerProductId || null,
        priceUser: basePrice,
        stock: -1,
        metadata: { inputLabel: inputLabel || 'Target / Catatan Pesanan' },
        variants: {
          create: variants.map((v) => ({
            name: String(v.name).trim(),
            priceUser: Number(v.priceUser),
            priceReseller: v.priceReseller ? Number(v.priceReseller) : null,
            priceVip: v.priceVip ? Number(v.priceVip) : null,
            stock: v.stock === '' || v.stock === undefined ? -1 : parseInt(v.stock, 10),
            providerSku: v.providerSku ? String(v.providerSku).trim() : null
          }))
        }
      },
      include: { variants: true }
    });

    res.status(201).json({ message: 'Produk & varian berhasil diterbitkan!', product });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Penjual kirim hasil pesanan -> status DELIVERED (menunggu konfirmasi buyer / auto-escrow)
router.post('/orders/:id/deliver', requireAuth, async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!store || !order || order.storeId !== store.id) throw new Error('Pesanan tidak ditemukan.');
    if (!req.body.deliveryResult?.trim()) throw new Error('Isi hasil/data pesanan wajib diisi.');

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { status: 'DELIVERED', deliveryResult: req.body.deliveryResult.trim() }
    });

    await createNotification({
      userId: order.buyerId,
      type: 'ORDER',
      title: `Pesanan #${order.orderCode} Telah Dikirim Penjual`,
      message: 'Cek hasil pesanan kamu dan klik Konfirmasi Diterima jika sudah sesuai.',
      linkUrl: '/orders'
    });
    res.json({ message: 'Pesanan dikirim ke pembeli.', order: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Ajukan Pencairan Saldo (Withdrawal)
router.post('/withdraw', requireAuth, async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (!store || store.status !== 'ACTIVE') throw new Error('Toko tidak aktif.');
    const amount = Number(req.body.amount);
    if (amount < 10000) throw new Error('Minimal pencairan Rp 10.000.');

    const wd = await prisma.$transaction(async (tx) => {
      await mutateWalletAtomic(tx, {
        userId: req.user.id,
        amount: -amount,
        type: 'WITHDRAWAL',
        referenceType: 'WITHDRAWAL',
        description: `Pengajuan pencairan saldo ke ${req.body.bankName} (${req.body.accountNumber})`
      });
      return tx.withdrawal.create({
        data: {
          storeId: store.id,
          userId: req.user.id,
          amount,
          bankName: req.body.bankName,
          accountNumber: req.body.accountNumber,
          accountName: req.body.accountName
        }
      });
    });
    res.status(201).json({ message: 'Permintaan pencairan diajukan.', withdrawal: wd });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Admin cepat Approve Toko (agar bisa langsung dites di Tahap 4)
router.post('/admin/:id/approve', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const store = await prisma.store.update({
    where: { id: req.params.id },
    data: { status: 'ACTIVE', isVerified: true }
  });
  await prisma.user.update({ where: { id: store.ownerId }, data: { role: 'RESELLER', memberLevel: 'RESELLER' } });
  await createNotification({
    userId: store.ownerId,
    type: 'SYSTEM',
    title: 'Toko Kamu Disetujui!',
    message: `Selamat! Toko ${store.name} kini aktif dan terverifikasi.`,
    linkUrl: '/seller'
  });
  res.json({ message: 'Toko disetujui & aktif.', store });
});

router.put("/ai-settings", requireAuth, async (req, res) => {
  try {
    const store = await prisma.store.findUnique({ where: { ownerId: req.user.id } });
    if (!store) throw new Error("Toko tidak ditemukan.");
    const updated = await prisma.store.update({
      where: { id: store.id },
      data: {
        aiAssistantEnabled: Boolean(req.body.aiAssistantEnabled),
        aiKnowledgeExtra: req.body.aiKnowledgeExtra ?? store.aiKnowledgeExtra
      }
    });
    res.json({ message: "Pengaturan AI Asisten disimpan.", store: updated });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

export default router;
