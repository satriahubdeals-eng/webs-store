import { prisma } from '../../config/database.js';
import { getSetting } from '../../utils/settings.js';
import { mutateWalletAtomic } from '../wallet/wallet.service.js';
import { createNotification } from './notification.service.js';

export async function processReferralBonus({ buyer, order, ip }) {
  if (!buyer.referredById || buyer.referredById === buyer.id) return;

  const cfg = await getSetting('referral_config', { enabled: true, type: 'FIXED', value: 2500, minFirstOrder: 10000 });
  if (!cfg?.enabled) return;
  if (Number(order.totalPaid) < Number(cfg.minFirstOrder || 0)) return;

  const already = await prisma.referralReward.findUnique({ where: { refereeId: buyer.id } });
  if (already) return;

  const referrer = await prisma.user.findUnique({ where: { id: buyer.referredById } });
  if (!referrer || referrer.status !== 'ACTIVE') return;

  // Anti-abuse sederhana: cek IP sama dengan referrer atau IP sudah dipakai klaim sebelumnya
  const ipDup = ip ? await prisma.referralReward.findFirst({ where: { ipAddress: ip, referrerId: referrer.id } }) : null;
  const isSameIp = ip && referrer.lastLoginIp && ip === referrer.lastLoginIp;

  const bonus = cfg.type === 'PERCENT'
    ? Math.round((Number(order.totalPaid) * Number(cfg.value)) / 100)
    : Number(cfg.value || 2500);

  if (isSameIp || ipDup) {
    await prisma.referralReward.create({
      data: {
        referrerId: referrer.id,
        refereeId: buyer.id,
        firstOrderId: order.id,
        bonusAmount: bonus,
        status: 'BLOCKED_ABUSE',
        ipAddress: ip || null
      }
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.referralReward.create({
      data: {
        referrerId: referrer.id,
        refereeId: buyer.id,
        firstOrderId: order.id,
        bonusAmount: bonus,
        status: 'CREDITED',
        ipAddress: ip || null
      }
    });
    await mutateWalletAtomic(tx, {
      userId: referrer.id,
      amount: bonus,
      type: 'REFERRAL_BONUS',
      referenceType: 'REFERRAL',
      referenceId: buyer.id,
      idempotencyKey: `ref_bonus_${buyer.id}`,
      description: `Bonus referral transaksi pertama @${buyer.username}`
    });
  });

  await createNotification({
    userId: referrer.id,
    type: 'SYSTEM',
    title: 'Bonus Referral Masuk!',
    message: `Rp ${bonus.toLocaleString('id-ID')} masuk ke saldomu dari transaksi pertama @${buyer.username}.`,
    linkUrl: '/wallet'
  });
}
