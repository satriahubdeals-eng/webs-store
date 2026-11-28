import { prisma } from '../../config/database.js';

/**
 * Mutasi saldo ATOMIK dengan row-level lock (FOR UPDATE) & idempotency.
 * amount > 0 untuk kredit, amount < 0 untuk debit.
 */
export async function mutateWalletAtomic(tx, {
  userId,
  amount,
  type,
  description,
  referenceType = null,
  referenceId = null,
  idempotencyKey = null,
  createdById = null
}) {
  const numericAmount = Number(amount);
  if (isNaN(numericAmount) || numericAmount === 0) {
    throw new Error('Nominal mutasi tidak valid.');
  }

  // Cek idempotency agar transaksi tidak pernah diproses 2x
  if (idempotencyKey) {
    const existingLedger = await tx.walletLedger.findUnique({ where: { idempotencyKey } });
    if (existingLedger) {
      return { ledger: existingLedger, duplicate: true };
    }
  }

  // Lock row wallet di PostgreSQL (anti race-condition)
  const wallets = await tx.$queryRaw`
    SELECT id, balance, "frozenBalance"
    FROM "Wallet"
    WHERE "userId" = ${userId}
    FOR UPDATE
  `;

  if (!wallets.length) {
    throw new Error('Wallet pengguna tidak ditemukan.');
  }

  const wallet = wallets[0];
  const balanceBefore = Number(wallet.balance);
  const balanceAfter = Number((balanceBefore + numericAmount).toFixed(2));

  if (balanceAfter < 0) {
    throw new Error('Saldo tidak mencukupi.');
  }

  await tx.wallet.update({
    where: { id: wallet.id },
    data: { balance: balanceAfter }
  });

  const ledger = await tx.walletLedger.create({
    data: {
      walletId: wallet.id,
      userId,
      type,
      amount: numericAmount,
      balanceBefore,
      balanceAfter,
      referenceType,
      referenceId,
      description,
      idempotencyKey,
      createdById
    }
  });

  return { ledger, balanceAfter, duplicate: false };
}

export async function getWalletSummary(userId) {
  const wallet = await prisma.wallet.findUnique({ where: { userId } });
  const recentLedger = await prisma.walletLedger.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 25
  });
  return { wallet, recentLedger };
}
