import { Router } from 'express';
import * as authService from '../services/auth/auth.service.js';
import { protect } from '../middlewares/auth.middleware.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';
import { respond } from '../utils/respond.js';

const router = Router();

router.post(
  '/register',
  rateLimit({ limit: 10 }),
  respond((r) => authService.register(r.body), 201, 'Đăng ký thành công.'),
);
router.post(
  '/login',
  rateLimit({ limit: 5, failedOnly: true }),
  respond((r) => authService.login(r.body), 200, 'Đăng nhập thành công.'),
);
router.post(
  '/refresh-token',
  rateLimit({ limit: 30 }),
  respond((r) => authService.refresh(r.body), 200, 'Đã làm mới phiên.'),
);
router.get(
  '/me',
  protect,
  respond((r) => authService.getProfile(r.user._id), 200, 'Lấy hồ sơ thành công.'),
);
router.post(
  '/logout',
  protect,
  respond(
    async (r) => {
      await authService.logout(r.user._id, r.auth.sessionId);
      return null;
    },
    200,
    'Đã đăng xuất.',
  ),
);
router.patch(
  '/profile',
  protect,
  respond((r) => authService.updateProfile(r.user._id, r.body), 200, 'Đã cập nhật hồ sơ.'),
);
router.post(
  '/onboarding',
  protect,
  respond((r) => authService.completeOnboarding(r.user._id, r.body), 200, 'Đã hoàn tất làm quen.'),
);
router.post(
  '/change-password',
  protect,
  rateLimit({ limit: 5 }),
  respond(
    async (r) => {
      await authService.changePassword(r.user._id, r.body);
      return null;
    },
    200,
    'Đã đổi mật khẩu. Hãy đăng nhập lại.',
  ),
);

export default router;
