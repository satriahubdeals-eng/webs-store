import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Memulai seeding database LAPAKIN...');

  const adminPassword = await argon2.hash('AdminLapakin#2026');
  const admin = await prisma.user.upsert({
    where: { email: 'admin@lapakin.cdnsatria.my.id' },
    update: {},
    create: {
      name: 'Super Admin Lapakin',
      username: 'adminlapakin',
      email: 'admin@lapakin.cdnsatria.my.id',
      passwordHash: adminPassword,
      role: 'ADMIN',
      memberLevel: 'VIP',
      referralCode: 'LAPAKINADMIN',
      wallet: { create: { balance: 0, frozenBalance: 0 } }
    }
  });
  console.log(`✅ Admin siap: ${admin.email}`);

  const categories = [
    { name: 'Apps Premium', slug: 'apps-premium', icon: 'sparkles', defaultOrderType: 'INSTANT', sortOrder: 1 },
    { name: 'Topup & Jual Beli Game', slug: 'topup-game', icon: 'gamepad-2', defaultOrderType: 'INSTANT', sortOrder: 2 },
    { name: 'Sewa & Open Bot WhatsApp', slug: 'bot-whatsapp', icon: 'bot', defaultOrderType: 'INSTANT', sortOrder: 3 },
    { name: 'REST API', slug: 'rest-api', icon: 'code-2', defaultOrderType: 'INSTANT', sortOrder: 4 },
    { name: 'Boosting Sosmed', slug: 'boosting-sosmed', icon: 'trending-up', defaultOrderType: 'INSTANT', sortOrder: 5 },
    { name: 'Order Kuota', slug: 'order-kuota', icon: 'wifi', defaultOrderType: 'INSTANT', sortOrder: 6 },
    { name: 'Panel VPS & Nokos (PO)', slug: 'vps-nokos', icon: 'server', defaultOrderType: 'PO_MANUAL', sortOrder: 7 }
  ];

  for (const cat of categories) {
    await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name, defaultOrderType: cat.defaultOrderType, sortOrder: cat.sortOrder },
      create: cat
    });
  }
  console.log(`✅ ${categories.length} kategori produk berhasil dibuat.`);

  const settings = [
    { key: 'global_fee_percent', value: { percent: 5.0, escrowAutoReleaseHours: 24 } },
    { key: 'referral_config', value: { enabled: true, type: 'FIXED', value: 2500, minFirstOrder: 10000 } },
    {
      key: 'manual_banks',
      value: [
        { bank: 'BCA', accountNumber: '1234567890', accountName: 'LAPAKIN DIGITAL' },
        { bank: 'DANA', accountNumber: '081234567890', accountName: 'LAPAKIN DIGITAL' }
      ]
    },
    {
      key: 'terms_and_conditions',
      value: {
        title: 'Syarat & Ketentuan LAPAKIN',
        content: 'Seluruh transaksi di LAPAKIN menggunakan sistem saldo dan escrow demi keamanan pembeli dan penjual. Penyalahgunaan referral, kecurangan lelang, atau transaksi fiktif akan mengakibatkan pembekuan akun permanen.'
      }
    }
  ];

  for (const setting of settings) {
    await prisma.platformSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: setting
    });
  }
  console.log('✅ Pengaturan platform & S&K awal siap.');
}

main()
  .catch((e) => {
    console.error('❌ Seed gagal:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
