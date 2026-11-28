import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { Server as SocketIOServer } from 'socket.io';
import { BRAND } from './config/brand.js';
import { prisma } from './config/database.js';
import { attachUser, requireAuth, requireRole } from './middlewares/auth.js';
import { apiLimiter } from './middlewares/rateLimit.js';
import authRoutes from './modules/auth/auth.routes.js';
import walletRoutes from './modules/wallet/wallet.routes.js';
import catalogRoutes from './modules/catalog/catalog.routes.js';
import { getProductBySlug } from './modules/catalog/catalog.service.js';
import orderRoutes from './modules/orders/order.routes.js';
import { runAutoEscrowRelease } from './modules/orders/order.service.js';
import storeRoutes from './modules/stores/store.routes.js';
import chatRoutes from './modules/chat/chat.routes.js';
import { tryAiSellerReply } from './modules/chat/ai-assistant.service.js';
import auctionRoutes from './modules/auctions/auction.routes.js';
import { setAuctionIO, finalizeEndedAuctions } from './modules/auctions/auction.service.js';
import engagementRoutes from './modules/engagement/engagement.routes.js';
import voucherRoutes from './modules/engagement/voucher.routes.js';
import notificationRoutes from './modules/engagement/notification.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import { setSocketIO } from './modules/engagement/notification.service.js';

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, { cors: { origin: BRAND.domain, credentials: true } });
setSocketIO(io);
setAuctionIO(io);

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.resolve('src/views'));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf.toString(); } }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser(process.env.COOKIE_SECRET));
app.use(express.static(path.resolve('public')));
app.use(attachUser);
app.use((req, res, next) => { res.locals.brand = BRAND; next(); });

app.use('/api', apiLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/auctions', auctionRoutes);
app.use('/api/vouchers', voucherRoutes);
app.use('/api/engagement', engagementRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);

app.get('/', (req, res) => res.redirect(req.user ? '/catalog' : '/login'));
app.get('/login', (req, res) => req.user ? res.redirect('/catalog') : res.render('auth', { mode: 'login', ref: '' }));
app.get('/register', (req, res) => req.user ? res.redirect('/catalog') : res.render('auth', { mode: 'register', ref: req.query.ref || '' }));
app.get('/forgot-password', (req, res) => res.render('forgot-password'));
app.get('/catalog', requireAuth, (req, res) => res.render('catalog'));
app.get('/auctions', requireAuth, (req, res) => res.render('auctions'));
app.get('/product/:slug', requireAuth, async (req, res) => {
  const product = await getProductBySlug(req.params.slug, req.user.memberLevel, req.user.id);
  if (!product) return res.redirect('/catalog');
  res.render('product-detail', { product });
});
app.get('/orders', requireAuth, (req, res) => res.render('orders'));

app.get('/orders/:id/invoice', requireAuth, async (req, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        buyerId: req.user.id
      },
      include: {
        buyer: { select: { id: true, username: true } },
        store: { select: { id: true, name: true, slug: true } },
        product: {
          include: {
            store: { select: { id: true, name: true, slug: true } }
          }
        }
      }
    });

    if (!order) {
      return res.status(404).send('Invoice tidak ditemukan atau akses ditolak.');
    }

    res.render('order-invoice', {
      order,
      active: 'orders'
    });
  } catch (error) {
    next(error);
  }
});

app.get('/wallet', requireAuth, (req, res) => res.render('wallet'));
app.get('/profile', requireAuth, (req, res) => res.render('profile'));
app.get('/seller', requireAuth, (req, res) => res.render('seller'));
app.get('/chat', requireAuth, (req, res) => res.render('chat'));
app.get('/admin', requireAuth, requireRole('ADMIN'), (req, res) => res.render('admin-dashboard'));
app.get('/admin/settings', requireAuth, requireRole('ADMIN'), (req, res) => res.render('admin-settings'));

app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'OK', brand: BRAND.name, port: BRAND.port, database: 'CONNECTED' });
  } catch (error) {
    res.status(500).json({ status: 'ERROR', message: error.message });
  }
});

app.use((err, req, res, next) => res.status(400).json({ error: err.message || 'Terjadi kesalahan server.' }));

io.on('connection', (socket) => {
  socket.on('auth:join', (userId) => { if (userId) socket.join(`user:${userId}`); });
  socket.on('chat:join', (roomId) => { if (roomId) socket.join(`room:${roomId}`); });
  socket.on('chat:send', async ({ roomId, senderId, content }) => {
    if (!roomId || !senderId || !content?.trim()) return;
    try {
      const room = await prisma.chatRoom.findUnique({ where: { id: roomId }, include: { store: true } });
      if (!room) return;
      const senderType = room.store.ownerId === senderId ? 'SELLER' : 'USER';
      const msg = await prisma.chatMessage.create({ data: { roomId, senderId, senderType, content: content.trim() } });
      await prisma.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: new Date() } });
      io.to(`room:${roomId}`).emit('chat:message', msg);

      // Jika pesan dari pembeli & AI Asisten aktif di toko, AI balas otomatis
      if (senderType === 'USER') {
        tryAiSellerReply({ room, userMessage: content.trim(), io }).catch(() => {});
      }
    } catch {}
  });
});

setInterval(() => { runAutoEscrowRelease().catch(() => {}); }, 5 * 60 * 1000);
setInterval(() => { finalizeEndedAuctions().catch(() => {}); }, 30 * 1000);

server.listen(BRAND.port, () => console.log(`🚀 ${BRAND.name} berjalan di http://localhost:${BRAND.port}`));
