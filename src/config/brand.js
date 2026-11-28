export const BRAND = {
  name: process.env.APP_NAME || 'LAPAKIN',
  tagline: 'Satu Saldo, Semua Kebutuhan Digital — Instan, Aman, & Terverifikasi.',
  domain: process.env.APP_URL || 'https://lapakin.cdnsatria.my.id',
  logo: process.env.APP_LOGO || 'https://fileps.cdnsatria.my.id/f/ce2b35577cac64f1.jpg',
  port: Number(process.env.PORT) || 4002,
  theme: {
    primary: '#1E3A8A',
    accent: '#06B6D4',
    glow: '#38BDF8',
    style: 'ios-glassmorphism'
  }
};
