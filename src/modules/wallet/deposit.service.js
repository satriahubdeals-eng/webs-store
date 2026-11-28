import { prisma } from '../../config/database.js';
import { generateCode } from '../../utils/crypto.js';
import { getSetting } from '../../utils/settings.js';
import { mutateWalletAtomic } from './wallet.service.js';

export async function getManualBanks() {
  return (await getSetting('manual_banks', [])) || [];
}

export async function listActiveChannels() {
  return prisma.paymentChannel.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, feeFlat: true, feePercent: true, minAmount: true, maxAmount: true },
    orderBy: { name: 'asc' }
  });
}

export async function createCasakuDeposit({ userId, amount, channelCode }) {
  const numericAmount = Number(amount);
  if (numericAmount < 5000) throw new Error('Minimal deposit Rp 5.000.');

  const channel = channelCode
    ? await prisma.paymentChannel.findUnique({ where: { code: channelCode } })
    : await prisma.paymentChannel.findFirst({ where: { provider: 'CASAKU', isActive: true } });

  if (!channel || !channel.isActive || !channel.apiKey) {
    return {
      fallbackManual: true,
      message: 'Channel Casaku belum aktif atau sedang gangguan. Silakan gunakan metode Bayar Manual.',
      manualBanks: await getManualBanks()
    };
  }

  if (numericAmount < Number(channel.minAmount) || numericAmount > Number(channel.maxAmount)) {
    throw new Error(`Nominal untuk ${channel.name} harus antara Rp ${Number(channel.minAmount).toLocaleString('id-ID')} - Rp ${Number(channel.maxAmount).toLocaleString('id-ID')}.`);
  }

  const depositCode = generateCode('DEP', 8);
  const baseUrl = process.env.CASAKU_BASE_URL || 'https://api.casaku.id';

  try {
    const response = await fetch(`${baseUrl}/v1/deposit/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${channel.apiKey}`,
        'X-Merchant-Id': channel.keyId
      },
      body: JSON.stringify({
        merchant_id: channel.keyId,
        channel: channel.code.replace('CASAKU_', ''),
        reference_id: depositCode,
        amount: numericAmount,
        callback_url: `${process.env.APP_URL}/api/wallet/webhooks/casaku/${channel.code}`,
        return_url: `${process.env.APP_URL}/wallet`
      }),
      signal: AbortSignal.timeout(8000)
    });

    const data = await response.json();
    if (!response.ok || !data?.data?.payment_url) {
      throw new Error(data?.message || 'Gagal membuat tagihan Casaku');
    }

    const fee = Number(data.data.fee || channel.feeFlat || 0);
    const deposit = await prisma.deposit.create({
      data: {
        depositCode,
        userId,
        method: 'CASAKU',
        channelCode: channel.code,
        amount: numericAmount,
        fee,
        totalPayable: numericAmount + fee,
        status: 'PENDING',
        externalRef: String(data.data.trx_id || depositCode),
        paymentUrl: data.data.payment_url,
        idempotencyKey: `dep_init_${depositCode}`,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
      }
    });
    return { fallbackManual: false, deposit };
  } catch (err) {
    return {
      fallbackManual: true,
      message: `${channel.name} gagal merespons (${err.message}). Gunakan Bayar Manual.`,
      manualBanks: await getManualBanks()
    };
  }
}

export async function handleCasakuCallback({ externalRef, referenceId, status }) {
  if (!['PAID', 'SUCCESS', 'SETTLED'].includes(String(status).toUpperCase())) {
    return { ignored: true };
  }
  const deposit = await prisma.deposit.findFirst({
    where: { OR: [{ externalRef: String(externalRef) }, { depositCode: String(referenceId) }] }
  });
  if (!deposit) throw new Error('Deposit tidak ditemukan.');
  if (deposit.status === 'SUCCESS') return { duplicate: true, deposit };

  return prisma.$transaction(async (tx) => {
    const updated = await tx.deposit.update({
      where: { id: deposit.id },
      data: { status: 'SUCCESS', verifiedAt: new Date() }
    });
    await mutateWalletAtomic(tx, {
      userId: deposit.userId,
      amount: Number(deposit.amount),
      type: 'DEPOSIT',
      referenceType: 'DEPOSIT',
      referenceId: deposit.id,
      idempotencyKey: `casaku_cb_${deposit.id}`,
      description: `Deposit ${deposit.channelCode || 'Casaku'} #${deposit.depositCode}`
    });
    await tx.notification.create({
      data: {
        userId: deposit.userId,
        type: 'DEPOSIT',
        title: 'Deposit Berhasil!',
        message: `Saldo Rp ${Number(deposit.amount).toLocaleString('id-ID')} (#${deposit.depositCode}) telah masuk.`,
        linkUrl: '/wallet'
      }
    });
    return { deposit: updated };
  });
}

export async function createManualDeposit({ userId, amount, bankDestination, proofImageUrl }) {
  const numericAmount = Number(amount);
  if (numericAmount < 5000) throw new Error('Minimal deposit Rp 5.000.');
  const depositCode = generateCode('MAN', 8);
  return prisma.deposit.create({
    data: {
      depositCode,
      userId,
      method: 'MANUAL',
      amount: numericAmount,
      fee: 0,
      totalPayable: numericAmount,
      status: 'WAITING_VERIFICATION',
      bankDestination,
      proofImageUrl,
      idempotencyKey: `manual_${depositCode}`
    }
  });
}

export async function verifyManualDeposit({ depositId, adminId, action, reason, ip }) {
  const deposit = await prisma.deposit.findUnique({ where: { id: depositId } });
  if (!deposit || deposit.status !== 'WAITING_VERIFICATION') throw new Error('Deposit tidak valid.');
  if (action === 'REJECT' && !reason?.trim()) throw new Error('Alasan penolakan wajib diisi.');

  return prisma.$transaction(async (tx) => {
    if (action === 'APPROVE') {
      const updated = await tx.deposit.update({
        where: { id: depositId },
        data: { status: 'SUCCESS', verifiedById: adminId, verifiedAt: new Date() }
      });
      await mutateWalletAtomic(tx, {
        userId: deposit.userId,
        amount: Number(deposit.amount),
        type: 'DEPOSIT',
        referenceType: 'DEPOSIT',
        referenceId: deposit.id,
        idempotencyKey: `manual_approve_${deposit.id}`,
        createdById: adminId,
        description: `Deposit manual disetujui #${deposit.depositCode}`
      });
      await tx.adminAuditLog.create({
        data: { adminId, action: 'APPROVE_MANUAL_DEPOSIT', targetType: 'DEPOSIT', targetId: deposit.id, reason: reason || 'Valid', ipAddress: ip }
      });
      return updated;
    }
    const updated = await tx.deposit.update({
      where: { id: depositId },
      data: { status: 'REJECTED', rejectionReason: reason, verifiedById: adminId, verifiedAt: new Date() }
    });
    await tx.adminAuditLog.create({
      data: { adminId, action: 'REJECT_MANUAL_DEPOSIT', targetType: 'DEPOSIT', targetId: deposit.id, reason, ipAddress: ip }
    });
    return updated;
  });
}
