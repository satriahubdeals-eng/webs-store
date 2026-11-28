import { prisma } from '../../config/database.js';

export async function validateVoucher({ code, userId, subtotal }) {
  if (!code?.trim()) return null;
  const voucher = await prisma.voucher.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!voucher || !voucher.isActive) throw new Error('Kode voucher tidak ditemukan atau tidak aktif.');
  if (voucher.expiresAt <= new Date()) throw new Error('Voucher sudah kedaluwarsa.');
  if (voucher.usedCount >= voucher.quota) throw new Error('Kuota voucher sudah habis.');
  if (Number(subtotal) < Number(voucher.minPurchase)) {
    throw new Error(`Minimal transaksi Rp ${Number(voucher.minPurchase).toLocaleString('id-ID')}.`);
  }

  const used = await prisma.voucherUsage.findUnique({
    where: { voucherId_userId: { voucherId: voucher.id, userId } }
  });
  if (used) throw new Error('Kamu sudah pernah memakai voucher ini.');

  let discount = voucher.type === 'PERCENT'
    ? (Number(subtotal) * Number(voucher.value)) / 100
    : Number(voucher.value);

  if (voucher.maxDiscount && discount > Number(voucher.maxDiscount)) {
    discount = Number(voucher.maxDiscount);
  }
  discount = Math.min(Number(subtotal), Math.round(discount));

  return { voucher, discount };
}
