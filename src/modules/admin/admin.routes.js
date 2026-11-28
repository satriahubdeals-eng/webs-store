import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { getSetting, setSetting } from '../../utils/settings.js';
import { sendWhatsAppWebhook } from '../../utils/waWebhook.js';
import { mutateWalletAtomic } from '../wallet/wallet.service.js';

const router = Router();
router.use(requireAuth, requireRole('ADMIN'));

// Overview + Data Grafik 7 Hari & Donut Status
router.get('/overview', async (req, res) => {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const [usersCount, ordersCount, activeStores, pendingStores, pendingDeposits, pendingPoOrders, recentOrders, revenueAgg, complaints] = await Promise.all([
    prisma.user.count(),
    prisma.order.count(),
    prisma.store.count({ where: { status: 'ACTIVE' } }),
    prisma.store.findMany({ where: { status: 'PENDING' }, include: { owner: { select: { username: true } } }, take: 10 }),
    prisma.deposit.findMany({ where: { status: 'WAITING_VERIFICATION' }, include: { user: { select: { username: true } } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.order.findMany({ where: { orderType: 'PO_MANUAL', status: { in: ['WAITING_ADMIN', 'PROCESSING'] } }, include: { buyer: { select: { username: true } }, product: { select: { name: true } } }, take: 10 }),
    prisma.order.findMany({ orderBy: { createdAt: 'desc' }, include: { buyer: { select: { username: true } }, product: { select: { name: true } } }, take: 8 }),
    prisma.order.aggregate({ where: { status: { in: ['COMPLETED', 'DELIVERED'] } }, _sum: { totalPaid: true } }),
    prisma.complaint.findMany({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } }, include: { reporter: { select: { username: true } } }, take: 10 })
  ]);

  // Hitung omzet harian 7 hari terakhir
  const weekOrders = await prisma.order.findMany({
    where: { createdAt: { gte: since } },
    select: { createdAt: true, totalPaid: true, status: true }
  });
  const dailyMap = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(5, 10);
    dailyMap[d] = 0;
  }
  const statusCounts = { COMPLETED: 0, PROCESSING: 0, CANCELLED: 0 };
  for (const o of weekOrders) {
    const day = o.createdAt.toISOString().slice(5, 10);
    if (dailyMap[day] !== undefined && ['COMPLETED', 'DELIVERED'].includes(o.status)) {
      dailyMap[day] += Number(o.totalPaid);
    }
    if (['COMPLETED', 'DELIVERED'].includes(o.status)) statusCounts.COMPLETED++;
    else if (['CANCELLED', 'REFUNDED'].includes(o.status)) statusCounts.CANCELLED++;
    else statusCounts.PROCESSING++;
  }

  res.json({
    stats: {
      usersCount,
      ordersCount,
      activeStores,
      totalRevenue: Number(revenueAgg._sum.totalPaid || 0),
      pendingCount: pendingStores.length + pendingDeposits.length + pendingPoOrders.length + complaints.length
    },
    chart: { labels: Object.keys(dailyMap), revenue: Object.values(dailyMap), statusCounts },
    pendingStores,
    pendingDeposits,
    pendingPoOrders,
    recentOrders,
    complaints
  });
});

// Multi-Key Casaku Channels CRUD (DANA, GoPay, ShopeePay, dll)
router.get('/payment-channels', async (req, res) => {
  const channels = await prisma.paymentChannel.findMany({ orderBy: { code: 'asc' } });
  res.json({ channels });
});

router.post('/payment-channels', async (req, res) => {
  try {
    const { code, name, keyId, apiKey, webhookSecret, feeFlat, minAmount, maxAmount, isActive } = req.body;
    if (!code || !name) throw new Error('Kode dan nama channel wajib diisi.');
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const ch = await prisma.paymentChannel.upsert({
      where: { code: cleanCode },
      update: {
        name, keyId: keyId || '', apiKey: apiKey || '', webhookSecret: webhookSecret || '',
        feeFlat: Number(feeFlat || 0), minAmount: Number(minAmount || 5000),
        maxAmount: Number(maxAmount || 10000000), isActive: Boolean(isActive)
      },
      create: {
        code: cleanCode, name, keyId: keyId || '', apiKey: apiKey || '', webhookSecret: webhookSecret || '',
        feeFlat: Number(feeFlat || 0), minAmount: Number(minAmount || 5000),
        maxAmount: Number(maxAmount || 10000000), isActive: Boolean(isActive)
      }
    });
    res.json({ message: `Channel ${ch.name} berhasil disimpan!`, channel: ch });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Settings Umum
router.get('/settings', async (req, res) => {
  const keys = ['global_fee_percent', 'okeconnect_config', 'indosmm_config', 'wa_webhook_config', 'manual_banks', 'groq_config', 'terms_and_conditions', 'maintenance_mode'];
  const entries = await Promise.all(keys.map(async (k) => [k, await getSetting(k, {})]));
  res.json({ settings: Object.fromEntries(entries) });
});

router.put('/settings/:key', async (req, res) => {
  try {
    const { key } = req.params;
    await setSetting(key, req.body.value);
    await prisma.adminAuditLog.create({
      data: { adminId: req.user.id, action: `SETTING_${key.toUpperCase()}`, targetType: 'SETTING', targetId: key, reason: 'Update via Admin Panel', ipAddress: req.ip }
    });
    res.json({ message: `Pengaturan ${key} tersimpan.` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/settings/test-wa', async (req, res) => {
  const result = await sendWhatsAppWebhook({
    event: 'TEST_PING', phone: req.body.phone, title: 'Tes Webhook LAPAKIN',
    message: 'Halo! Webhook Bot WhatsApp LAPAKIN aktif & terhubung.'
  });
  res.json(result);
});

// Pengumuman Global + Notifikasi ke Semua User
router.post('/announcements', async (req, res) => {
  try {
    const { title, message, level } = req.body;
    if (!title || !message) throw new Error('Judul dan isi pengumuman wajib diisi.');
    const ann = await prisma.announcement.create({ data: { title, message, level: level || 'INFO' } });
    const users = await prisma.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    if (users.length) {
      await prisma.notification.createMany({
        data: users.map((u) => ({ userId: u.id, type: 'ANNOUNCEMENT', title, message, linkUrl: '/catalog' }))
      });
    }
    res.status(201).json({ message: `Pengumuman dikirim ke ${users.length} user!`, announcement: ann });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Kelola User (Adjust Saldo / Suspend / Aktifkan)
router.post('/users/adjust-balance', async (req, res) => {
  try {
    const { username, amount, reason } = req.body;
    if (!username || !amount || !reason?.trim()) throw new Error('Username, nominal, dan alasan wajib diisi.');
    const target = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
    if (!target) throw new Error('User tidak ditemukan.');
    await prisma.$transaction(async (tx) => {
      await mutateWalletAtomic(tx, {
        userId: target.id, amount: Number(amount), type: 'ADMIN_ADJUSTMENT',
        referenceType: 'ADMIN', referenceId: req.user.id, createdById: req.user.id,
        description: `Penyesuaian Admin: ${reason.trim()}`
      });
      await tx.adminAuditLog.create({
        data: { adminId: req.user.id, action: 'MANUAL_BALANCE_ADJUST', targetType: 'USER', targetId: target.id, reason: reason.trim(), ipAddress: req.ip }
      });
    });
    res.json({ message: `Saldo @${target.username} diperbarui.` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/complaints/:id/resolve', async (req, res) => {
  const updated = await prisma.complaint.update({
    where: { id: req.params.id },
    data: { status: req.body.status || 'RESOLVED', adminNote: req.body.adminNote || 'Diselesaikan Admin', resolvedById: req.user.id, resolvedAt: new Date() }
  });
  res.json({ message: 'Status komplain diperbarui.', complaint: updated });
});

export default router;
