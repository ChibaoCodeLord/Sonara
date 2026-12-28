import 'dotenv/config';
import { connectDB } from '../src/config/db.js';
import { User } from '../src/models/user.model.js';
import mongoose from 'mongoose';

const email = process.env.ADMIN_EMAIL || process.argv[2] || 'admin@sonara.com';
const rawPassword = process.env.ADMIN_PASSWORD || process.argv[3] || 'Admin@123456';
const name = process.env.ADMIN_NAME || process.argv[4] || 'Quản trị viên Sonara';

try {
  await connectDB();

  let user = await User.findOne({ email });
  if (user) {
    user.display_name = name;
    user.role = 'admin';
    user.admin_tier = 'super_admin';
    user.status = 'active';
    user.password_hash = rawPassword; // pre('save') will hash it
    await user.save();
    console.log(`[Admin] Đã cập nhật tài khoản admin hiện có: ${email}`);
  } else {
    user = new User({
      email,
      display_name: name,
      role: 'admin',
      admin_tier: 'super_admin',
      status: 'active',
      password_hash: rawPassword // pre('save') will hash it
    });
    await user.save();
    console.log(`[Admin] Đã tạo thành công tài khoản admin mới: ${email}`);
  }

  console.log('-----------------------------------------');
  console.log(` Email:    ${email}`);
  console.log(` Mật khẩu: ${rawPassword}`);
  console.log(` Vai trò:  admin`);
  console.log('-----------------------------------------');
  process.exit(0);
} catch (error) {
  console.error('[Admin] Lỗi khi tạo tài khoản admin:', error);
  process.exit(1);
}

