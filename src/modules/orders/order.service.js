import { validateVoucher } from "../engagement/voucher.service.js";
import { processReferralBonus } from "../engagement/referral.service.js";
import crypto from 'crypto';
import { prisma } from '../../config/database.js';
import { generateCode } from '../../utils/crypto.js';
import { getSetting } from '../../utils/settings.js';
import { sendWhatsAppWebhook } from '../../utils/waWebhook.js';
import { mutateWalletAtomic } from '../wallet/wallet.service.js';
import { resolveMemberPrice } from '../catalog/catalog.service.js';
import { createNotification } from '../engagement/notification.service.js';
import { processOkeConnectOrder } from '../providers/okeconnect.service.js';
import { processIndoSmmOrder } from '../providers/indosmm.service.js';

export async function createOrder({ buyer, productId, variantId = null, quantity = 1, targetData = {}, voucherCode = null, ip = null }) {
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: { category: true, store: true, variants: { where: { isActive: true } } }
  });

  if (!product || product.status !== 'ACTIVE') throw new Error('Produk tidak ditemukan atau nonaktif.');
  if (product.store && product.store.status !== 'ACTIVE') throw new Error('Toko sedang tidak aktif.');

  let selectedVariant = null;
  if (product.variants.length > 0) {
    selectedVariant = variantId ? product.variants.find((v) => v.id === variantId) : product.variants[0];
    if (!selectedVariant) throw new Error('Varian produk tidak valid.');
    if (selectedVariant.stock !== -1 && selectedVariant.stock < qty) throw new Error('Stok varian tidak mencukupi.');
  } else if (product.stock !== -1 && product.stock < qty) {
    throw new Error('Stok produk tidak mencukupi.');
  }

  const unitPrice = resolveMemberPrice(selectedVariant || product, buyer.memberLevel);
  const subtotal = Number((unitPrice * qty).toFixed(2));
  let voucherData = null;
  if (voucherCode) voucherData = await validateVoucher({ code: voucherCode, userId: buyer.id, subtotal });
  const discountAmount = voucherData ? voucherData.discount : 0;
  const totalPaid = Math.max(0, Number((subtotal - discountAmount).toFixed(2)));

  const globalFeeCfg = await getSetting('global_fee_percent', { percent: 5.0, escrowAutoReleaseHours: 24 });
  const feePercent = product.storeId
    ? Number(product.store?.customFeePercent ?? product.category?.customFeePercent ?? globalFeeCfg.percent ?? 5)
    : 0;
  const platformFeeAmount = Number(((totalPaid * feePercent) / 100).toFixed(2));
  const sellerNetAmount = product.storeId ? Number((totalPaid - platformFeeAmount).toFixed(2)) : 0;

  const orderCode = generateCode('ORD', 8);
  const isInstant = product.orderType === 'INSTANT';
  const targetCombined = targetData?.serverId ? `${targetData.target}${targetData.serverId}` : (targetData?.target || '');

  // Eksekusi transaksi database awal (potong saldo atomik)
  let order = await prisma.$transaction(async (tx) => {
    await mutateWalletAtomic(tx, {
      userId: buyer.id,
      amount: -totalPaid,
      type: 'PURCHASE',
      referenceType: 'ORDER',
      referenceId: orderCode,
      idempotencyKey: `ord_pay_${orderCode}`,
      description: `Beli ${product.name}${selectedVariant ? ` (${selectedVariant.name})` : ''} x${qty} (#${orderCode})`
    });

    if (selectedVariant && selectedVariant.stock !== -1) {
      await tx.productVariant.update({ where: { id: selectedVariant.id }, data: { stock: { decrement: qty } } });
    } else if (!selectedVariant && product.stock !== -1) {
      await tx.product.update({ where: { id: product.id }, data: { stock: { decrement: qty } } });
    }
    await tx.product.update({ where: { id: product.id }, data: { totalSold: { increment: qty } } });

    let status = isInstant ? 'PROCESSING' : 'WAITING_ADMIN';
    let deliveryResult = null;
    let escrowStatus = 'NONE';
    let escrowReleaseAt = null;
    let completedAt = null;

    if (product.storeId) {
      escrowStatus = 'HELD';
      status = isInstant ? 'DELIVERED' : 'PROCESSING';
      escrowReleaseAt = new Date(Date.now() + (globalFeeCfg.escrowAutoReleaseHours || 24) * 3600 * 1000);
    }

    let generatedApiKey = null;
    if (isInstant && product.category?.slug === 'rest-api') {
      generatedApiKey = `lpk_live_${crypto.randomBytes(20).toString('hex')}`;
      const limit = Number(product.metadata?.requestLimit || 50000);
      deliveryResult = `API KEY: ${generatedApiKey}\nVarian: ${selectedVariant?.name || 'Standard'}\nLimit: ${limit.toLocaleString('id-ID')} req/bulan`;
      status = 'COMPLETED';
      completedAt = new Date();
    } else if (isInstant && !product.providerCode && !product.storeId) {
      deliveryResult = product.metadata?.autoDeliveryTemplate || `Pesanan #${orderCode} (${selectedVariant?.name || product.name}) diproses untuk target: ${targetCombined || '-'}`;
      status = 'COMPLETED';
      completedAt = new Date();
    }

    const created = await tx.order.create({
      data: {
        orderCode,
        buyerId: buyer.id,
        storeId: product.storeId,
        productId: product.id,
        variantId: selectedVariant?.id || null,
        variantName: selectedVariant?.name || null,
        quantity: qty,
        unitPrice,
        subtotal,
        voucherId: voucherData?.voucher?.id || null,
        discountAmount,
        platformFeePercent: feePercent,
        platformFeeAmount,
        sellerNetAmount,
        totalPaid,
        orderType: product.orderType,
        status,
        targetData,
        deliveryResult,
        escrowStatus,
        escrowReleaseAt,
        completedAt
      },
      include: { product: true, store: true }
    });

    if (generatedApiKey) {
      await tx.apiSubscription.create({
        data: {
          userId: buyer.id,
          orderId: created.id,
          apiKey: generatedApiKey,
          planName: `${product.name} - ${selectedVariant?.name || 'Standard'}`,
          requestLimit: Number(product.metadata?.requestLimit || 50000),
          expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000)
        }
      });
    }

    if (voucherData) {
      await tx.voucher.update({ where: { id: voucherData.voucher.id }, data: { usedCount: { increment: 1 } } });
      await tx.voucherUsage.create({ data: { voucherId: voucherData.voucher.id, userId: buyer.id, orderId: created.id } });
    }
    return created;
  });

  // Proses otomatis pihak ketiga (OkeConnect H2H / IndoSMM Booster)
  const activeSku = selectedVariant?.providerSku || product.providerProductId;
  if (isInstant && product.providerCode && activeSku) {
    let providerRes = null;
    if (product.providerCode === 'OKECONNECT') {
      providerRes = await processOkeConnectOrder({ orderCode, sku: activeSku, target: targetCombined });
    } else if (product.providerCode === 'INDO_SMM') {
      providerRes = await processIndoSmmOrder({
        serviceId: activeSku,
        target: targetData?.target,
        quantity: Number(targetData?.smmQuantity || qty)
      });
    }

    if (providerRes) {
      if (providerRes.ok) {
        order = await prisma.order.update({
          where: { id: order.id },
          data: { status: 'COMPLETED', deliveryResult: providerRes.deliveryResult, completedAt: new Date() },
          include: { product: true, store: true }
        });
      } else {
        // Provider gagal -> Auto-refund saldo pembeli secara atomik
        order = await prisma.$transaction(async (tx) => {
          await mutateWalletAtomic(tx, {
            userId: buyer.id,
            amount: totalPaid,
            type: 'REFUND',
            referenceType: 'ORDER',
            referenceId: orderCode,
            idempotencyKey: `ord_prov_refund_${orderCode}`,
            description: `Auto-refund gagal provider (${product.providerCode}) #${orderCode}`
          });
          return tx.order.update({
            where: { id: order.id },
            data: { status: 'REFUNDED', deliveryResult: `Gagal diproses provider: ${providerRes.message}\nSaldo dikembalikan otomatis.` },
            include: { product: true, store: true }
          });
        });
      }
    }
  }

  // Notifikasi in-app + Kirim Invoice ke Bot WhatsApp via Webhook
  await createNotification({
    userId: buyer.id,
    type: 'ORDER',
    title: `Invoice #${orderCode} (${order.status})`,
    message: `${product.name}${selectedVariant ? ` - ${selectedVariant.name}` : ''} • Rp ${totalPaid.toLocaleString('id-ID')}`,
    linkUrl: '/orders'
  });

  if (buyer.phone) {
    sendWhatsAppWebhook({
      event: 'ORDER_INVOICE',
      phone: buyer.phone,
      title: `Invoice LAPAKIN #${orderCode}`,
      message: `*INVOICE LAPAKIN*\nNo. Order: #${orderCode}\nProduk: ${product.name}${selectedVariant ? ` (${selectedVariant.name})` : ''}\nTarget: ${targetCombined || '-'}\nTotal: Rp ${totalPaid.toLocaleString('id-ID')}\nStatus: *${order.status}*\n\n${order.deliveryResult || 'Pesanan sedang diproses.'}`,
      data: { orderCode, status: order.status, totalPaid, productName: product.name }
    });
  }

  processReferralBonus({ buyer, order, ip }).catch(() => {});
  return order;
}

export async function releaseEscrow(orderId, triggeredBy = 'BUYER') {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { store: true } });
  if (!order) throw new Error('Pesanan tidak ditemukan.');
  if (order.escrowStatus !== 'HELD' || !order.store) throw new Error('Pesanan tidak memiliki dana escrow aktif.');

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.order.update({
      where: { id: order.id },
      data: { status: 'COMPLETED', escrowStatus: 'RELEASED', completedAt: new Date() }
    });
    await mutateWalletAtomic(tx, {
      userId: order.store.ownerId,
      amount: Number(order.sellerNetAmount),
      type: 'ESCROW_RELEASE',
      referenceType: 'ORDER',
      referenceId: order.orderCode,
      idempotencyKey: `escrow_rel_${order.orderCode}`,
      description: `Pencairan Escrow #${order.orderCode}`
    });
    await tx.store.update({ where: { id: order.store.id }, data: { totalSales: { increment: order.quantity } } });
    return res;
  });

  await createNotification({
    userId: order.store.ownerId,
    type: 'ORDER',
    title: `Dana Escrow Cair #${order.orderCode}`,
    message: `Rp ${Number(order.sellerNetAmount).toLocaleString('id-ID')} masuk ke saldo aktif.`,
    linkUrl: '/wallet'
  });
  return updated;
}

export async function runAutoEscrowRelease() {
  const due = await prisma.order.findMany({
    where: { escrowStatus: 'HELD', status: 'DELIVERED', escrowReleaseAt: { lte: new Date() } },
    select: { id: true }
  });
  for (const o of due) await releaseEscrow(o.id, 'AUTO').catch(() => {});
}

export async function updatePoOrderByAdmin({ orderId, adminId, status, deliveryResult, adminNote, ip }) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { product: true, buyer: true } });
  if (!order) throw new Error('Pesanan tidak ditemukan.');
  if (['COMPLETED', 'CANCELLED', 'REFUNDED'].includes(order.status)) throw new Error(`Pesanan sudah final (${order.status}).`);

  const updated = await prisma.$transaction(async (tx) => {
    const data = { status, adminNote: adminNote || order.adminNote };
    if (deliveryResult !== undefined) data.deliveryResult = deliveryResult;
    if (status === 'COMPLETED') data.completedAt = new Date();
    const resOrder = await tx.order.update({ where: { id: orderId }, data });

    if (status === 'CANCELLED') {
      await mutateWalletAtomic(tx, {
        userId: order.buyerId,
        amount: Number(order.totalPaid),
        type: 'REFUND',
        referenceType: 'ORDER',
        referenceId: order.orderCode,
        idempotencyKey: `ord_refund_${order.orderCode}`,
        createdById: adminId,
        description: `Refund pesanan PO dibatalkan #${order.orderCode}`
      });
    }
    await tx.adminAuditLog.create({
      data: { adminId, action: `PO_${status}`, targetType: 'ORDER', targetId: order.id, reason: adminNote || status, ipAddress: ip }
    });
    return resOrder;
  });

  if (order.buyer?.phone) {
    sendWhatsAppWebhook({
      event: 'ORDER_UPDATE',
      phone: order.buyer.phone,
      title: `Update PO #${order.orderCode}`,
      message: `Pesanan *${order.product.name}* (#${order.orderCode}) kini berstatus *${status}*.\n\n${deliveryResult || ''}`,
      data: { orderCode: order.orderCode, status }
    });
  }
  return updated;
}
