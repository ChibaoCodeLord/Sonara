import dns from 'node:dns';
import mongoose from 'mongoose';
import { ENV } from './env.js';

// Cấu hình DNS công cộng (Google/Cloudflare) để tránh lỗi querySrv ECONNREFUSED trên mạng gia đình
if (ENV.MONGO_URI && ENV.MONGO_URI.startsWith('mongodb+srv://') && !process.env.VERCEL) {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
  } catch (_e) {
    // Bỏ qua nếu môi trường không cho phép cấu hình DNS
  }
}

let cachedConnectPromise = null;

export const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (!cachedConnectPromise) {
    cachedConnectPromise = mongoose
      .connect(ENV.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
      .then((conn) => {
        console.log(`[Database] Kết nối MongoDB Atlas thành công: ${conn.connection.host}`);
        return conn;
      })
      .catch((error) => {
        cachedConnectPromise = null;
        console.error(`[Database Error] Không thể kết nối MongoDB: ${error.message}`);
        if (process.env.VERCEL) {
          throw error;
        }
        process.exit(1);
      });
  }
  return cachedConnectPromise;
};
