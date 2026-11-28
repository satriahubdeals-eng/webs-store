import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { uploadProof } from '../../middlewares/upload.js';
import { verifyHmacSignature } from '../../utils/crypto.js';
import { getWalletSummary } from './wallet.service.js';
import {
  getManualBanks,
  listActiveChannels,
  createCasakuDeposit,
  handleCasakuCallback,
  createManualDeposit,
  verifyManualDeposit
} from './deposit.service.js';

const router = Router();

router.get('/summary', requireAuth, async (req, res) => {
  const [summary, deposits, channels, banks] = await Promise.all([
    getWalletSummary(req.user.id),
    prisma.deposit.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    listActiveChannels(),
    getManualBanks()
  ]);
  res.json({ ...summary, deposits, channels, banks });
});

router.post('/deposit/casaku', requireAuth, async (req, res) => {
  try {
    const result = await createCasakuDeposit({
      userId: req.user.id,
      amount: req.body.amount,
      channelCode: req.body.channelCode
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/deposit/manual', requireAuth, uploadProof.single('proof'), async (req, res) => {
  try {
    if (!req.file) throw new Error('Bukti transfer wajib diunggah.');
    const deposit = await createManualDeposit({
      userId: req.user.id,
      amount: req.body.amount,
      bankDestination: req.body.bankDestination || 'Rekening Admin',
      proofImageUrl: `/uploads/${req.file.filename}`
    });
    res.status(201).json({ message: 'Bukti terkirim. Menunggu verifikasi Admin.', deposit });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Callback Casaku per channel (verifikasi secret sesuai channel masing-masing)
router.post('/webhooks/casaku/:channelCode?', async (req, res) => {
  try {
    const sig = req.headers['x-casaku-signature'] || req.headers['x-signature'];
    const ch = req.params.channelCode
      ? await prisma.paymentChannel.findUnique({ where: { code: req.params.channelCode } })
      : null;
    const secret = ch?.webhookSecret || process.env.CASAKU_WEBHOOK_SECRET;
    if (!verifyHmacSignature(req.rawBody || JSON.stringify(req.body), sig, secret)) {
      return res.status(401).json({ error: 'Signature tidak valid.' });
    }
    const result = await handleCasakuCallback({
      externalRef: req.body.trx_id || req.body.external_ref,
      referenceId: req.body.reference_id,
      status: req.body.status
    });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/admin/deposits/:id/verify', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    const updated = await verifyManualDeposit({
      depositId: req.params.id,
      adminId: req.user.id,
      action: req.body.action,
      reason: req.body.reason,
      ip: req.ip
    });
    res.json({ message: 'Deposit diperbarui.', deposit: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
