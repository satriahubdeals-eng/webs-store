import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  const cats = await prisma.category.findMany();
  const bySlug = Object.fromEntries(cats.map((c) => [c.slug, c.id]));

  const samples = [
    {
      categoryId: bySlug['apps-premium'],
      name: 'Canva Pro Private Invite',
      slug: 'canva-pro-1-bulan',
      thumbnailUrl: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&w=800&q=80',
      description: 'Akses Canva Pro full fitur via invite email resmi (bukan akun sharing). Mendukung Brand Kit, Magic Resize, dan jutaan aset premium. Garansi penuh selama masa aktif.',
      orderType: 'INSTANT',
      priceUser: 12000, priceReseller: 9500, priceVip: 8000, stock: 50,
      metadata: { inputLabel: 'Email Canva Kamu', autoDeliveryTemplate: 'Link invite Canva Pro telah dikirim ke email target.' },
      variants: [
        { name: '1 Bulan Private', priceUser: 12000, priceReseller: 9500, priceVip: 8000, stock: 50 },
        { name: '3 Bulan Private', priceUser: 30000, priceReseller: 25000, priceVip: 22000, stock: 30 },
        { name: '1 Tahun Private', priceUser: 85000, priceReseller: 72000, priceVip: 65000, stock: 20 }
      ]
    },
    {
      categoryId: bySlug['topup-game'],
      name: 'Mobile Legends Diamonds (Instan H2H)',
      slug: 'mlbb-86-dm',
      thumbnailUrl: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=800&q=80',
      description: 'Topup Diamonds Mobile Legends resmi 100% legal proses kilat 1-5 detik otomatis 24 jam. Masukkan User ID dan Server ID dengan benar.',
      orderType: 'INSTANT',
      priceUser: 21500, priceReseller: 20200, priceVip: 19800, stock: -1,
      metadata: { inputLabel: 'User ID (Server ID) — contoh: 12345678 (2021)' },
      variants: [
        { name: '86 Diamonds', priceUser: 21500, priceReseller: 20200, priceVip: 19800, stock: -1 },
        { name: '172 Diamonds', priceUser: 42500, priceReseller: 40500, priceVip: 39500, stock: -1 },
        { name: 'Weekly Diamond Pass', priceUser: 28500, priceReseller: 27000, priceVip: 26500, stock: -1 }
      ]
    },
    {
      categoryId: bySlug['bot-whatsapp'],
      name: 'Sewa Bot WhatsApp Multifungsi',
      slug: 'sewa-bot-wa-30h',
      thumbnailUrl: 'https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&w=800&q=80',
      description: 'Bot WhatsApp aktif 24/7 di server VPS khusus. Dilengkapi AI Assistant, Downloader, Anti-Link, Store Menu, dan Mini Game interaktif.',
      orderType: 'INSTANT',
      priceUser: 15000, priceReseller: 12000, priceVip: 10000, stock: 30,
      metadata: { inputLabel: 'Link Grup WhatsApp' },
      variants: [
        { name: 'Sewa 30 Hari (1 Grup)', priceUser: 15000, priceReseller: 12000, priceVip: 10000, stock: 30 },
        { name: 'Open Jadi Bot (Full Akses 30H)', priceUser: 45000, priceReseller: 38000, priceVip: 35000, stock: 10 }
      ]
    },
    {
      categoryId: bySlug['rest-api'],
      name: 'LAPAKIN REST API Subscription',
      slug: 'lapakin-rest-api-pro',
      thumbnailUrl: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=800&q=80',
      description: 'Langganan REST API berkecepatan tinggi (AI, Downloader, Social Checker, Tools). API Key langsung aktif otomatis setelah pembayaran.',
      orderType: 'INSTANT',
      priceUser: 25000, priceReseller: 20000, priceVip: 17500, stock: -1,
      metadata: { inputLabel: 'Nama Proyek / Aplikasi', requestLimit: 50000 },
      variants: [
        { name: 'Starter (25.000 Req/Bln)', priceUser: 15000, priceReseller: 12500, priceVip: 11000, stock: -1 },
        { name: 'Pro (50.000 Req/Bln)', priceUser: 25000, priceReseller: 20000, priceVip: 17500, stock: -1 },
        { name: 'Enterprise (200.000 Req/Bln)', priceUser: 75000, priceReseller: 65000, priceVip: 60000, stock: -1 }
      ]
    },
    {
      categoryId: bySlug['boosting-sosmed'],
      name: 'Boosting Followers Instagram HQ',
      slug: 'ig-followers-1k-hq',
      thumbnailUrl: 'https://images.unsplash.com/photo-1611162616305-c69b3fa7fbe0?auto=format&fit=crop&w=800&q=80',
      description: 'Penambahan followers Instagram kualitas tinggi (akun realistis, garansi refill 30 hari). Pastikan akun tidak dikunci/private.',
      orderType: 'INSTANT',
      priceUser: 18000, priceReseller: 15000, priceVip: 13500, stock: -1,
      metadata: { inputLabel: 'Username Instagram (tanpa @)' },
      variants: [
        { name: '500 Followers HQ', priceUser: 10000, priceReseller: 8500, priceVip: 7500, stock: -1 },
        { name: '1.000 Followers HQ', priceUser: 18000, priceReseller: 15000, priceVip: 13500, stock: -1 }
      ]
    },
    {
      categoryId: bySlug['order-kuota'],
      name: 'Paket Data Telkomsel Nasional',
      slug: 'tsel-15gb-30h',
      thumbnailUrl: 'https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=800&q=80',
      description: 'Kuota utama 24 jam seluruh jaringan 4G/5G Telkomsel, masuk otomatis tanpa perlu kode OTP.',
      orderType: 'INSTANT',
      priceUser: 42000, priceReseller: 40500, priceVip: 39800, stock: -1,
      metadata: { inputLabel: 'Nomor HP Tujuan (08xxx)' },
      variants: [
        { name: '15 GB / 30 Hari', priceUser: 42000, priceReseller: 40500, priceVip: 39800, stock: -1 },
        { name: '30 GB / 30 Hari', priceUser: 74000, priceReseller: 71500, priceVip: 70000, stock: -1 }
      ]
    },
    {
      categoryId: bySlug['vps-nokos'],
      name: 'VPS Cloud Singapore Full Root (PO Admin)',
      slug: 'vps-ubuntu-4gb-sg-po',
      thumbnailUrl: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=800&q=80',
      description: 'VPS Cloud lokasi Singapore Full Root Access (Ubuntu/Debian). Diproses manual oleh Admin maksimal 30 menit, data IP & password dikirim ke riwayat pesanan.',
      orderType: 'PO_MANUAL',
      priceUser: 65000, priceReseller: 58000, priceVip: 55000, stock: 15,
      metadata: { inputLabel: 'OS Pilihan & Catatan (contoh: Ubuntu 24.04)' },
      variants: [
        { name: '2GB RAM / 1 vCPU SG', priceUser: 40000, priceReseller: 35000, priceVip: 32000, stock: 15 },
        { name: '4GB RAM / 2 vCPU SG', priceUser: 65000, priceReseller: 58000, priceVip: 55000, stock: 15 },
        { name: '8GB RAM / 4 vCPU SG', priceUser: 115000, priceReseller: 105000, priceVip: 98000, stock: 10 }
      ]
    }
  ];

  for (const item of samples) {
    if (!item.categoryId) continue;
    const { variants, ...prodData } = item;
    const prod = await prisma.product.upsert({
      where: { slug: prodData.slug },
      update: { thumbnailUrl: prodData.thumbnailUrl, description: prodData.description, name: prodData.name },
      create: prodData
    });

    const existingVars = await prisma.productVariant.count({ where: { productId: prod.id } });
    if (existingVars === 0 && variants?.length) {
      await prisma.productVariant.createMany({
        data: variants.map((v) => ({ ...v, productId: prod.id }))
      });
    }
  }
  console.log('✅ Produk berfoto + multi-varian berhasil di-seed.');
}

main().finally(() => prisma.$disconnect());
