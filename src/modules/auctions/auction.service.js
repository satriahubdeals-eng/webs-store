import { prisma } from '../../config/database.js';
import { getSetting } from '../../utils/settings.js';
import { mutateWalletAtomic } from '../wallet/wallet.service.js';
import { createNotification } from '../engagement/notification.service.js';

let auctionIo = null;
export function setAuctionIO(io) { auctionIo = io; }

export async function placeBid({ auctionId, bidderId, amount }) {
  const bidAmount = Number(amount);
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT * FROM "Auction" WHERE id = ${auctionId} FOR UPDATE
    `;
    const auction = rows[0];
    if (!auction || auction.status !== 'LIVE') throw new Error('Lelang tidak aktif.');
    if (new Date(auction.endTime) <= now) throw new Error('Waktu lelang sudah berakhir.');

    const store = await tx.store.findUnique({ where: { id: auction.storeId } });
    if (store?.ownerId === bidderId) throw new Error('Pemilik toko tidak boleh bid di lelang sendiri.');

    const minBid = auction.highestBidderId
      ? Number(auction.currentPrice) + Number(auction.bidIncrement)
      : Number(auction.startPrice);
    if (bidAmount < minBid) throw new Error(`Bid minimal Rp ${minBid.toLocaleString('id-ID')}.`);

    // 1. Kembalikan dana escrow bidder tertinggi sebelumnya (jika ada)
    const prevBidderId = auction.highestBidderId;
    const prevPrice = Number(auction.currentPrice);
    if (prevBidderId) {
      await mutateWalletAtomic(tx, {
        userId: prevBidderId,
        amount: prevPrice,
        type: 'AUCTION_UNLOCK',
        referenceType: 'AUCTION',
        referenceId: auctionId,
        description: `Pengembalian escrow bid tersalip: ${auction.title}`
      });
      await tx.wallet.update({
        where: { userId: prevBidderId },
        data: { frozenBalance: { decrement: prevPrice } }
      });
      await tx.auctionBid.updateMany({
        where: { auctionId, bidderId: prevBidderId, isEscrowLocked: true },
        data: { isEscrowLocked: false }
      });
    }

    // 2. Bekukan saldo bidder baru (escrow)
    await mutateWalletAtomic(tx, {
      userId: bidderId,
      amount: -bidAmount,
      type: 'AUCTION_LOCK',
      referenceType: 'AUCTION',
      referenceId: auctionId,
      description: `Escrow bid lelang: ${auction.title}`
    });
    await tx.wallet.update({
      where: { userId: bidderId },
      data: { frozenBalance: { increment: bidAmount } }
    });

    const bid = await tx.auctionBid.create({
      data: { auctionId, bidderId, amount: bidAmount, isEscrowLocked: true },
      include: { bidder: { select: { username: true } } }
    });

    // 3. Auto-extend jika bid masuk di detik-detik terakhir
    let newEndTime = new Date(auction.endTime);
    const remainingSec = (newEndTime.getTime() - now.getTime()) / 1000;
    const extendSec = Number(auction.autoExtendSeconds || 60);
    let extended = false;
    if (remainingSec <= extendSec) {
      newEndTime = new Date(now.getTime() + extendSec * 1000);
      extended = true;
    }

    const updated = await tx.auction.update({
      where: { id: auctionId },
      data: { currentPrice: bidAmount, highestBidderId: bidderId, endTime: newEndTime }
    });

    return { updated, bid, prevBidderId, extended };
  });

  if (result.prevBidderId && result.prevBidderId !== bidderId) {
    await createNotification({
      userId: result.prevBidderId,
      type: 'AUCTION',
      title: 'Bid Kamu Tersalip!',
      message: `Ada bid lebih tinggi di "${result.updated.title}". Dana escrow dikembalikan ke saldomu.`,
      linkUrl: '/auctions'
    });
  }

  if (auctionIo) {
    auctionIo.emit('auction:update', {
      auctionId,
      currentPrice: Number(result.updated.currentPrice),
      endTime: result.updated.endTime,
      highestBidder: result.bid.bidder.username,
      extended: result.extended
    });
  }

  return result.updated;
}

export async function finalizeEndedAuctions() {
  const ended = await prisma.auction.findMany({
    where: { status: 'LIVE', endTime: { lte: new Date() } },
    include: { store: true }
  });
  if (!ended.length) return;

  const feeCfg = await getSetting('global_fee_percent', { percent: 5.0 });

  for (const a of ended) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.auction.update({ where: { id: a.id }, data: { status: 'ENDED' } });
        if (a.highestBidderId) {
          const price = Number(a.currentPrice);
          const feePct = Number(a.store.customFeePercent ?? feeCfg.percent ?? 5);
          const net = Number((price - (price * feePct) / 100).toFixed(2));

          await tx.wallet.update({
            where: { userId: a.highestBidderId },
            data: { frozenBalance: { decrement: price } }
          });
          await mutateWalletAtomic(tx, {
            userId: a.store.ownerId,
            amount: net,
            type: 'ESCROW_RELEASE',
            referenceType: 'AUCTION',
            referenceId: a.id,
            idempotencyKey: `auc_win_${a.id}`,
            description: `Hasil lelang "${a.title}" (Net setelah fee ${feePct}%)`
          });
        }
      });

      if (a.highestBidderId) {
        await createNotification({
          userId: a.highestBidderId,
          type: 'AUCTION',
          title: 'Selamat! Kamu Memenangkan Lelang',
          message: `Kamu memenangkan "${a.title}" sebesar Rp ${Number(a.currentPrice).toLocaleString('id-ID')}. Hubungi toko lewat Chat.`,
          linkUrl: '/chat'
        });
      }
    } catch {}
  }
}
