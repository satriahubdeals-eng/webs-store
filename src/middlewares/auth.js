import jwt from 'jsonwebtoken';
import { prisma } from '../config/database.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_dev_secret';

export function signToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, username: user.username },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

export async function attachUser(req, res, next) {
  try {
    const token = req.cookies?.lapakin_token || req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      req.user = null;
      res.locals.user = null;
      return next();
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      include: { wallet: true }
    });
    if (!user || user.status !== 'ACTIVE') {
      res.clearCookie('lapakin_token');
      req.user = null;
      res.locals.user = null;
      return next();
    }
    req.user = user;
    res.locals.user = user;
    next();
  } catch {
    req.user = null;
    res.locals.user = null;
    next();
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
    }
    return res.redirect('/login');
  }
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Akses ditolak. Peran tidak mencukupi.' });
    }
    next();
  };
}
