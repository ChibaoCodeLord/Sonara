import { Router } from 'express';
import mongoose from 'mongoose';
import authRoutes from './auth.routes.js';
import trackRoutes from './track.routes.js';
import songRoutes from './song.routes.js';
import catalogRoutes from './catalog.routes.js';
import adminRoutes from './admin.routes.js';
import creatorRoutes from './creator.routes.js';
import humRoutes from './hum.routes.js';
import coreRoutes from './core.routes.js';
const router = Router();
const health = (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'OK' : 'UNAVAILABLE',
    db_status: ready ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString(),
  });
};
router.get('/health', health);
router.get('/ready', health);
router.get('/live', (_req, res) => res.json({ status: 'OK', timestamp: new Date().toISOString() }));
router.use('/auth', authRoutes);
router.use('/tracks', trackRoutes);
router.use('/catalog', catalogRoutes);
router.use('/songs', songRoutes);
router.use('/creator', creatorRoutes);
router.use('/hum', humRoutes);
router.use('/admin', adminRoutes);
router.use(coreRoutes);
export default router;
