import multer from 'multer';
import path from 'path';
import crypto from 'crypto';

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'public/uploads'),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `proof-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
});

export const uploadProof = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // Maksimal 2MB
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      return cb(new Error('Format file harus JPG, PNG, atau WEBP (maks 2MB).'));
    }
    cb(null, true);
  }
});
