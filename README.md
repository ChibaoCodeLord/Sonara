# Sonara — Nền tảng nghe nhạc & nhận diện giai điệu qua tiếng ngân nga (Hum to Search)

> **Ngân nga một đoạn, Sonara tìm ra bài hát.**  
> Ứng dụng nghe nhạc trực tuyến dành cho thị trường Việt Nam với 3 phân hệ phân quyền hoàn chỉnh: **Người nghe (User)**, **Nhà sáng tạo âm nhạc (Creator Studio)** và **Quản trị viên (Admin Portal)**.

---

## Mục lục

- [1. Tổng quan & Hệ thống thiết kế](#1-tổng-quan--hệ-thống-thiết-kế)
- [2. Kiến trúc thư mục & Công nghệ](#2-kiến-trúc-thư-mục--công-nghệ)
- [3. Hướng dẫn cài đặt, Seed dữ liệu & Khởi chạy](#3-hướng-dẫn-cài-đặt-seed-dữ-liệu--khởi-chạy)
- [4. Tài khoản kiểm thử cho 3 phân quyền](#4-tài-khoản-kiểm-thử-cho-3-phân-quyền)
- [5. Tài liệu màn hình & Chức năng theo phân quyền](#5-tài-liệu-màn-hình--chức-năng-theo-phân-quyền)
  - [5.1. Phân quyền Người nghe (User — 25 màn hình)](#51-phân-quyền-người-nghe-user--25-màn-hình)
  - [5.2. Phân quyền Nhà sáng tạo âm nhạc (Creator Studio — 12 màn hình)](#52-phân-quyền-nhà-sáng-tạo-âm-nhạc-creator-studio--12-màn-hình)
  - [5.3. Phân quyền Quản trị viên (Admin Portal — 22 màn hình)](#53-phân-quyền-quản-trị-viên-admin-portal--22-màn-hình)
- [6. Kiểm thử tự động](#6-kiểm-thử-tự-động)

---

## 1. Tổng quan & Hệ thống thiết kế

- **Nhận diện thương hiệu:** Wordmark `sonara` viết thường với dấu chấm tròn đỏ son (`#E5383B`) trong chữ `o` — đại diện cho nút thu âm và điểm giai điệu.
- **Bảng màu & Giao diện:** Hỗ trợ chuyển đổi Dark Mode (nền xám than ấm `#131213` / `#1B1A1B` / `#242223`) và Light Mode (`#FAF7F4` ngả kem). Màu nhấn duy nhất là đỏ son `#E5383B` (`#C42B2E` trên nền sáng), tách biệt với màu trạng thái lỗi (`#FF6B7A` / `#B42336`), thành công (`#3DB46D`) và cảnh báo (`#E8A317`).
- **Typography:** Phông chữ `Be Vietnam Pro` hỗ trợ đầy đủ tiếng Việt có dấu cho toàn bộ giao diện, kết hợp `IBM Plex Mono` cho thời lượng, số liệu và mã định danh (ISRC, ID).
- **Tính năng cốt lõi — Hum to Search:** Cho phép người dùng ngân nga hoặc hát nhép 5–15 giây để truy vấn giai điệu từ chỉ mục QBH (Query by Humming), hiển thị trực quan sóng âm theo biên độ thực, độ khớp theo phần trăm và tùy chọn phát ngay từ đoạn khớp.

---

## 2. Kiến trúc thư mục & Công nghệ

```text
Sonara/
├── Backend/                  # REST API Node.js + Express + MongoDB (Mongoose)
│   ├── scripts/              # Script seed 3 phân quyền (seed-all-roles.mjs), admin, catalog
│   └── src/
│       ├── config/           # Cấu hình môi trường & rate limit
│       ├── controllers/      # Controller auth & điều phối request
│       ├── middlewares/      # JWT auth, RBAC role check, upload audio/cover, rate limit
│       ├── models/           # User, Artist, Album, Track, Playlist, Creator, Admin, Hum models
│       ├── routes/           # auth, core, creator, hum, admin routes (/api/v1/*)
│       └── services/         # Nghiệp vụ User, Creator Studio, Admin Platform, Hum QBH, Audit Logs
├── Frontend/
│   └── website/              # Web App React 19 + Vite + Tailwind CSS + Zustand
│       ├── src/
│       │   ├── admin/        # Phân hệ Quản trị viên (/admin/*)
│       │   ├── creator/      # Phân hệ Nhà sáng tạo (/creator/*)
│       │   ├── components/   # Thương hiệu Sonara, Trình phát đáy/toàn màn hình, Modal Hum, Drawer
│       │   ├── pages/        # Phân hệ Người nghe (Auth, Onboarding, Khám phá, Thư viện, Tài khoản)
│       │   ├── store/        # Zustand stores (App, Player, Theme)
│       │   └── utils/        # API client thống nhất (/api/v1)
│       └── tests/            # Unit & integration tests (node --test, player, workspace)
├── qbh_ai/                   # Python QBH AI Service & ML Training (cổng 7860: v3/v6/v7/v8, DTW Cascade, CNN Reranker)
│   ├── configs/              # Cấu hình YAML huấn luyện (v7_256d, v8_2x_41f_256d)
│   ├── src/
│   │   ├── config/           # Cấu hình đường dẫn & biến môi trường runtime
│   │   ├── audio/            # Xử lý tín hiệu humming & trích xuất F0/SDTW runtime
│   │   ├── models/           # Conformer Backbone & CNN Reranker runtime
│   │   ├── retrieval/        # DemoEngine, V8 Two-Stage Index & FeedbackStore runtime
│   │   └── qbh_ml/           # Gói huấn luyện & đánh giá Metric Learning (audio, data, models, losses, retrieval, engine)
│   ├── scripts/              # CLI train.py, evaluate.py, search.py & script .bat Windows
│   ├── tests/                # Unit test hợp nhất cho runtime retrieval & ML training
│   ├── static/               # Web Demo UI độc lập
│   └── run_demo.py           # Entrypoint HTTP API / Demo
├── scripts/
│   └── dev-all.mjs           # Script khởi chạy đồng thời Backend + Frontend + Python QBH AI
├── package.json              # Lệnh 1-chạm `npm run dev` khởi động cả 3 dịch vụ
```

---

## 3. Hướng dẫn cài đặt, Seed dữ liệu & Khởi chạy

### Yêu cầu môi trường
- Node.js >= 20, npm >= 10
- MongoDB (Atlas hoặc Local) cấu hình trong `Backend/.env`

### Các bước chạy cục bộ

1. **Cài đặt dependencies:**
```bash
cd Backend && npm install
cd ../Frontend/website && npm install
```

2. **Seed dữ liệu đầy đủ cho cả 3 phân quyền (User, Creator, Admin):**
```bash
cd Backend
npm run seed:roles
```

3. **Khởi chạy đồng thời cả 3 dịch vụ bằng 1 lệnh duy nhất (Khuyên dùng):**
```bash
npm run dev
```
*(Chạy tại thư mục gốc `Sonara/`, hoặc dùng `npm run dev:all` từ `Backend/` hay `Frontend/website/` để bật cùng lúc Backend cổng `5000`, Web Frontend cổng `5173` và Python QBH Engine cổng `7860` với model tốt nhất `qbh_final_v8_finetune_best.pth`).*

4. **Hoặc khởi chạy từng dịch vụ riêng lẻ:**
```bash
# Terminal 1 — Backend API (cổng 5000)
cd Backend && npm run dev

# Terminal 2 — Web Frontend (cổng 5173, proxy /api → 127.0.0.1:5000)
cd Frontend/website && npm run dev -- --port 5173

# Terminal 3 — Python QBH AI (cổng 7860)
cd qbh_ai && python -u run_demo.py --no-browser --port 7860 --search-mode v8_sota --corpus catalog
```

Truy cập ứng dụng tại: `http://localhost:5173`

---

## 4. Tài khoản kiểm thử cho 3 phân quyền

Sau khi chạy `npm run seed:roles`, hệ thống tạo sẵn các tài khoản kiểm thử sau:

| Phân quyền | Vai trò hệ thống | Email | Mật khẩu | Đường dẫn truy cập | Ghi chú |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Người nghe** | `user` | `user@sonara.vn` | `Sonara@123` | `/login` | Tài khoản **Minh Anh**, đã có lịch sử nghe, lịch sử Hum, thông báo, playlist & gói thành viên |
| **Nhà sáng tạo** | `creator` | `creator@sonara.vn` | `Sonara@123` | `/login` → `/creator` | Nghệ sĩ **Trần Minh Khôi**, có sẵn bài hát Đã phát hành / Chờ duyệt / Bị từ chối, Album & Doanh thu |
| **Chờ duyệt Creator** | `user` (Pending App) | `applicant@sonara.vn` | `Sonara@123` | `/creator/onboarding` | Tài khoản có đơn đăng ký Creator đang ở trạng thái chờ Admin xét duyệt |
| **Quản trị viên (Super Admin)** | `super_admin` | `admin@sonara.vn` | `Admin@123456` | `/admin/login` | Toàn quyền cấu hình RBAC, AI Hum Ops, Flag tính năng, Duyệt bài, Kinh doanh & Nhật ký hệ thống |
| **Điều phối viên (Moderator)** | `moderator` | `moderator@sonara.vn` | `Admin@123456` | `/admin/login` | Quyền kiểm duyệt nội dung, xử lý báo cáo vi phạm, DMCA và hàng đợi duyệt bài Creator |

- **Mã xác thực 2FA (Dev/Test khi đăng nhập `/admin/login`):** nhập 6 chữ số bất kỳ theo định dạng `123456` (nếu môi trường dev bật bước 2FA) hoặc đăng nhập trực tiếp với cấu hình dev.
- **Mã giảm giá gói Premium khi thanh toán (`/checkout`):** `SONARA20` (giảm 20%), `TET2027` (giảm 35%).

---

## 5. Tài liệu màn hình & Chức năng theo phân quyền

Toàn bộ ảnh chụp dưới đây được chụp ở **độ phân giải Desktop `1440px` toàn trang (full height)** với dữ liệu thực từ Backend & MongoDB.

---

### 5.1. Phân quyền Người nghe (User — 25 màn hình)

#### 1. Chào mừng (`/welcome`)
- **Chức năng:** Poster lưới bìa album lệch nhịp giới thiệu bản sắc Sonara kèm thông điệp *"Ngân nga một đoạn, tìm ra bài hát."* Hỗ trợ đăng nhập nhanh bằng Email, Google, Apple, tạo tài khoản mới hoặc chọn *"Nghe thử không cần đăng nhập"*.

![Welcome](screenshots/user/01_welcome.png)

#### 2. Đăng nhập (`/login`)
- **Chức năng:** Biểu mẫu đăng nhập một cột với nhãn rõ ràng, nút hiện/ẩn mật khẩu, thông báo lỗi trực tiếp dưới ô nhập, liên kết khôi phục mật khẩu và nút chuyển sang đăng ký.

![Login](screenshots/user/02_login.png)

#### 3. Đăng ký tài khoản (`/signup`)
- **Chức năng:** Tạo tài khoản mới kèm thanh đo độ mạnh mật khẩu theo thời gian thực, checkbox đồng ý điều khoản dịch vụ và chính sách xử lý dữ liệu giọng nói cho tính năng Hum Search.

![Signup](screenshots/user/03_signup.png)

#### 4. Làm quen người dùng mới — Onboarding (`/onboarding`)
- **Chức năng:** Quy trình 3 bước cá nhân hóa trải nghiệm: (1) chọn tối thiểu 3 thể loại nhạc yêu thích, (2) chọn nghệ sĩ theo dõi từ lưới ảnh tròn, (3) cấp quyền micro và trải nghiệm ví dụ minh họa Hum to Search.

![Onboarding](screenshots/user/04_onboarding.png)

#### 5. Trang chủ (`/`)
- **Chức năng:** Lời chào cá nhân hóa theo thời gian trong ngày, nút kích hoạt nhanh *"Tìm bằng tiếng ngân nga"*, hàng **"Nghe tiếp"** 6 ô bấm phát ngay, khối **"Biên tập viên chọn"** nổi bật, thẻ trạng thái kho nhạc trực tuyến và các hàng cuộn ngang (*Dành cho bạn*, *Mới phát hành*, *Bảng xếp hạng Việt Nam*, *Nghệ sĩ bạn có thể thích*), cố định thanh phát đáy 88px.

![Home](screenshots/user/05_home.png)

#### 6. Tìm kiếm — Màn hình khám phá (`/search`)
- **Chức năng:** Ô tìm kiếm lớn tích hợp nút Hum trực tiếp, lịch sử tìm kiếm gần đây (hỗ trợ xóa từng mục hoặc xóa tất cả), từ khóa gợi ý nhanh và lưới danh mục thể loại đa sắc độ.

![Search](screenshots/user/06_search.png)

#### 7. Tìm kiếm — Kết quả đa tab (`/search?q=...`)
- **Chức năng:** Hiển thị **"Kết quả hàng đầu"** dạng thẻ lớn nổi bật kết hợp phân nhóm theo các tab **Tất cả / Bài hát / Nghệ sĩ / Album / Playlist** với nút phát trực tiếp và menu `...`.

![Search Results](screenshots/user/07_search_results.png)

#### 8. Bảng xếp hạng (`/charts`)
- **Chức năng:** Chuyển đổi giữa các tab **Việt Nam / Quốc tế / Spotlight**, hiển thị biểu đồ xu hướng Top 5 trong tuần và bảng xếp hạng 50 bài hát kèm hạng, mũi tên tăng/giảm thứ hạng, ảnh bìa, lượt nghe và thời lượng.

![Charts](screenshots/user/08_charts.png)

#### 9. Duyệt theo thể loại (`/browse`)
- **Chức năng:** Lưới tổng hợp các thể loại âm nhạc đặc trưng (V-Pop, Indie Việt, Ballad, Rap/Hip-Hop, R&B, Acoustic, EDM, Lo-Fi...) và các bộ sưu tập tuyển chọn theo tâm trạng.

![Browse](screenshots/user/09_browse.png)

#### 10. Chi tiết thể loại (`/category/:id`)
- **Chức năng:** Header phối màu theo thể loại đang chọn, danh sách playlist nổi bật và bảng các ca khúc thịnh hành nhất thuộc thể loại đó.

![Category Detail](screenshots/user/10_category.png)

#### 11. Kho nhạc trực tuyến & Catalog YouTube (`/youtube`)
- **Chức năng:** Trình duyệt kho bài hát mở rộng và dữ liệu catalog đồng bộ, hỗ trợ tìm kiếm nhanh, lọc theo nguồn và phát trực tiếp vào trình phát toàn cục.

![YouTube Catalog](screenshots/user/11_youtube_catalog.png)

#### 12. Thư viện cá nhân (`/library`)
- **Chức năng:** Quản lý tập trung qua các tab **Playlist / Bài đã thích / Nghệ sĩ / Album / Podcast**, hỗ trợ chuyển đổi chế độ xem lưới/danh sách, sắp xếp và tạo mới playlist.

![Library](screenshots/user/12_library.png)

#### 13. Lịch sử Hum Search (`/library/hum-history`)
- **Chức năng:** Lưu lại các lần ngân nga/tìm kiếm bài hát của người dùng, hiển thị thời gian, độ khớp và cho phép nghe lại bản thu (nếu người dùng bật lưu dữ liệu giọng nói) hoặc xóa từng mục.

![Hum History](screenshots/user/13_library_hum_history.png)

#### 14. Modal Hum to Search (Overlay toàn cục)
- **Chức năng:** Màn hình nhận diện giai điệu đặc trưng của Sonara gồm 2 chế độ (*Ngân nga / Hát* và *Nhạc đang phát quanh đây*), vòng tròn micro đỏ son nổi bật, thanh sóng âm phản hồi biên độ micro thực, màn hình phân tích đối chiếu chỉ mục QBH và kết quả khớp kèm nút phát từ đúng đoạn khớp + phản hồi *"Đúng bài này / Không phải"*.

![Hum Modal](screenshots/user/14_hum_modal.png)

#### 15. Lịch sử nghe nhạc (`/history`)
- **Chức năng:** Danh sách theo dòng thời gian các ca khúc người dùng đã phát gần đây, cho phép phát lại ngay hoặc thêm vào hàng đợi/playlist.

![Listening History](screenshots/user/15_history.png)

#### 16. Thống kê hoạt động nghe nhạc (`/activity`)
- **Chức năng:** Tổng hợp thống kê tuần gồm tổng phút nghe, chuỗi ngày nghe liên tục, biểu đồ hoạt động theo ngày, top nghệ sĩ và top thể loại nghe nhiều nhất.

![Activity](screenshots/user/16_activity.png)

#### 17. Nhập nhạc từ liên kết ngoài (`/import`)
- **Chức năng:** Cho phép dán liên kết bài hát/playlist, theo dõi hàng đợi tác vụ nhập (đang tải, đang xử lý, hoàn tất, lỗi) kèm hộp cảnh báo quy định bản quyền rõ ràng.

![Import Music](screenshots/user/17_import.png)

#### 18. Podcast & Chương trình âm thanh (`/podcasts`)
- **Chức năng:** Danh mục Podcast âm nhạc & trò chuyện nghệ sĩ, hiển thị tiến độ tập đã nghe, thời lượng còn lại và tùy chỉnh tốc độ phát `0.5x – 2.0x`.

![Podcasts](screenshots/user/18_podcasts.png)

#### 19. Hồ sơ cá nhân (`/profile`)
- **Chức năng:** Hiển thị thông tin tài khoản người nghe, ảnh đại diện, số playlist công khai, nghệ sĩ đang theo dõi, lịch sử gu âm nhạc và đường dẫn chỉnh sửa hồ sơ hoặc nâng cấp Creator.

![Profile](screenshots/user/19_profile.png)

#### 20. Trung tâm thông báo (`/notifications`)
- **Chức năng:** Gom nhóm thông báo theo *Hôm nay / Tuần này*, phân loại theo nghệ sĩ ra nhạc mới, kết quả Hum Search và thông báo hệ thống, hỗ trợ đánh dấu đã đọc.

![Notifications](screenshots/user/20_notifications.png)

#### 21. Cài đặt tài khoản (`/settings`)
- **Chức năng:** Tổ chức thành 6 tab cấu hình chuyên sâu: **Tài khoản**, **Phát nhạc** (chất lượng âm thanh, crossfade, chuẩn hóa âm lượng), **Giao diện** (Dark/Light mode), **Quyền riêng tư & Dữ liệu giọng nói** (bật/tắt lưu bản hum, xóa lịch sử thu âm), **Thiết bị**, và **Thông báo**.

![Settings](screenshots/user/21_settings.png)

#### 22. Nâng cấp gói Premium (`/premium`)
- **Chức năng:** Bảng so sánh minh bạch các gói **Miễn phí / Cá nhân / Gia đình / Sinh viên** tính bằng VNĐ, làm rõ quyền lợi nghe nhạc Lossless, không quảng cáo và Hum Search không giới hạn.

![Premium](screenshots/user/22_premium.png)

#### 23. Thanh toán gói dịch vụ (`/checkout`)
- **Chức năng:** Chọn phương thức thanh toán phổ biến tại Việt Nam (**VNPay, MoMo, Thẻ ngân hàng**), áp dụng mã giảm giá (ví dụ `SONARA20`, `TET2027`), xem tóm tắt đơn hàng và xác nhận kết quả giao dịch.

![Checkout](screenshots/user/23_checkout.png)

#### 24. Trung tâm trợ giúp (`/help`)
- **Chức năng:** Thanh tìm kiếm câu hỏi thường gặp (FAQ), phân nhóm chủ đề (Tài khoản, Hum Search, Thanh toán, Bản quyền) và biểu mẫu gửi yêu cầu hỗ trợ.

![Help](screenshots/user/24_help.png)

#### 25. Điều khoản sử dụng & Quyền riêng tư (`/legal/terms`)
- **Chức năng:** Bố cục đọc văn bản dài dễ theo dõi với mục lục điều hướng cố định bên cạnh, trình bày rõ Điều khoản sử dụng và Chính sách dữ liệu giọng nói.

![Legal](screenshots/user/25_legal.png)

---

### 5.2. Phân quyền Nhà sáng tạo âm nhạc (Creator Studio — 12 màn hình)

Không gian làm việc dành riêng cho nghệ sĩ/nhà sản xuất âm nhạc với thanh điều hướng trái riêng biệt, trình chuyển đổi nhiều hồ sơ nghệ sĩ và nút quay về trang nghe nhạc.

#### 1. Đăng ký trở thành Creator (`/creator/onboarding`)
- **Chức năng:** Quy trình 4 bước có thanh tiến trình: Giới thiệu quyền lợi → Khai báo thông tin nghệ sĩ → Xác minh danh tính & liên kết mạng xã hội → Cam kết bản quyền & chờ xét duyệt.

![Creator Onboarding](screenshots/creator/01_creator_onboarding.png)

#### 2. Nhận quyền hồ sơ nghệ sĩ có sẵn (`/creator/claim`)
- **Chức năng:** Tìm kiếm hồ sơ nghệ sĩ đã tồn tại trong catalog Sonara, gửi bằng chứng sở hữu (liên kết phân phối, giấy tờ đại diện) và theo dõi trạng thái xác minh.

![Creator Claim](screenshots/creator/02_creator_claim.png)

#### 3. Tổng quan Creator Studio (`/creator`)
- **Chức năng:** Hiển thị 4 chỉ số cốt lõi 28 ngày (Lượt nghe, Người nghe duy nhất, Người theo dõi mới, Lượt tìm thấy qua Hum), biểu đồ đường so sánh kỳ trước, khối *"Bài đang lên / Chờ duyệt"*, cảnh báo bài cần sửa/khiếu nại và nút hành động chính *"Tải bài hát mới"*.

![Creator Overview](screenshots/creator/03_creator_overview.png)

#### 4. Quản lý danh sách bài hát (`/creator/tracks`)
- **Chức năng:** Bảng danh sách ca khúc với đầy đủ trạng thái (*Bản nháp / Chờ duyệt / Đã phát hành / Bị từ chối / Đã gỡ*), bộ lọc theo trạng thái, tìm kiếm nhanh và chuyển tới trang chi tiết/chỉnh sửa.

![Creator Tracks](screenshots/creator/04_creator_tracks.png)

#### 5. Chi tiết & Lịch sử duyệt bài hát (`/creator/tracks/:id`)
- **Chức năng:** Gồm các tab **Thông tin / Lời bài hát / Thống kê / Lịch sử duyệt**, hiển thị chi tiết lý do kiểm duyệt viên từ chối hoặc yêu cầu chỉnh sửa kèm nút cập nhật gửi duyệt lại.

![Creator Track Detail](screenshots/creator/05_creator_track_detail.png)

#### 6. Quản lý Album / EP / Single (`/creator/albums`)
- **Chức năng:** Danh sách phát hành theo định dạng Single, EP, Album và biểu mẫu tạo album mới kèm sắp xếp thứ tự bài hát, ảnh bìa và lịch phát hành.

![Creator Albums](screenshots/creator/06_creator_albums.png)

#### 7. Tải bài hát mới — Wizard 7 bước (`/creator/upload`)
- **Chức năng:** Lưu nháp tự động qua 7 bước chuyên nghiệp: (1) Kéo thả file audio WAV/FLAC/MP3 kèm kiểm tra chất lượng, (2) Metadata & mã ISRC, (3) Ảnh bìa đạt chuẩn 3000px, (4) Credits & chia tỷ lệ đồng tác giả, (5) Soạn thảo & gắn mốc lời bài hát theo thời gian, (6) Khai báo bản quyền & bật/tắt lập chỉ mục Hum Search, (7) Xem trước & gửi duyệt.

![Creator Upload](screenshots/creator/07_creator_upload.png)

#### 8. Thống kê chuyên sâu & Chỉ số Hum (`/creator/analytics`)
- **Chức năng:** Phân tích lượt phát, tỷ lệ nghe hết bài, nguồn khám phá (Tìm kiếm / Playlist / Hum Search / Gợi ý), phân bố người nghe theo khu vực, nhóm tuổi và thống kê riêng hiệu quả nhận diện qua Hum. Hỗ trợ xuất file CSV.

![Creator Analytics](screenshots/creator/08_creator_analytics.png)

#### 9. Hồ sơ nghệ sĩ công khai (`/creator/profile`)
- **Chức năng:** Chỉnh sửa ảnh đại diện, ảnh bìa rộng, tiểu sử nghệ sĩ, liên kết mạng xã hội và xem trước giao diện trang công khai ngay bên cạnh biểu mẫu.

![Creator Profile](screenshots/creator/09_creator_profile.png)

#### 10. Báo cáo & Khiếu nại bản quyền (`/creator/reports`)
- **Chức năng:** Tiếp nhận thông báo vi phạm hoặc tranh chấp bản quyền liên quan đến bài hát của nghệ sĩ, gửi phản hồi giải trình (counter-notice) và theo dõi tiến trình xử lý của Admin.

![Creator Reports](screenshots/creator/10_creator_reports.png)

#### 11. Doanh thu & Thanh toán (`/creator/revenue`)
- **Chức năng:** Theo dõi số dư khả dụng, biểu đồ thu nhập theo tháng, cơ cấu chia tỷ lệ tác giả, cấu hình tài khoản ngân hàng nhận thanh toán và lịch sử rút tiền.

![Creator Revenue](screenshots/creator/11_creator_revenue.png)

#### 12. Cài đặt Studio & Phân quyền nhóm (`/creator/settings`)
- **Chức năng:** Quản lý thành viên cùng vận hành kênh nghệ sĩ (Chủ sở hữu / Biên tập / Chỉ xem), cấu hình nhận thông báo duyệt bài và chính sách Creator.

![Creator Settings](screenshots/creator/12_creator_settings.png)

---

### 5.3. Phân quyền Quản trị viên (Admin Portal — 22 màn hình)

Cổng điều hành mật độ thông tin cao (`44px` row density), thanh tìm kiếm lệnh nhanh toàn cục (`Ctrl+K`), điều hướng 8 nhóm chức năng và huy hiệu số lượng tác vụ chờ xử lý trực tiếp trên sidebar.

#### 1. Đăng nhập Quản trị viên (`/admin/login`)
- **Chức năng:** Biểu mẫu đăng nhập tách biệt cho đội ngũ vận hành, hỗ trợ bước xác thực 2 lớp (2FA) bằng mã 6 chữ số và cơ chế khóa tạm khi nhập sai nhiều lần.

![Admin Login](screenshots/admin/01_admin_login.png)

#### 2. Tổng quan hệ thống (`/admin`)
- **Chức năng:** Thẻ chỉ số realtime (bài hát công khai, người dùng, hàng đợi chờ duyệt/báo cáo, doanh thu Premium), biểu đồ lượt phát 14 ngày, khối **"Việc cần xử lý hôm nay"**, phân bổ nguồn thư viện và bảng nhật ký thao tác gần nhất.

![Admin Dashboard](screenshots/admin/02_admin_dashboard.png)

#### 3. Quản lý bài hát (`/admin/tracks`)
- **Chức năng:** Bảng quản lý toàn bộ catalog với bộ lọc theo nguồn (Cloudinary / Creator / Spotify / YouTube...), trạng thái hiển thị, nghe thử trực tiếp trong hàng, thêm mới, chỉnh sửa metadata hoặc ẩn/gỡ bài.

![Admin Tracks](screenshots/admin/03_admin_tracks.png)

#### 4. Quản lý nghệ sĩ (`/admin/artists`)
- **Chức năng:** Quản trị danh sách nghệ sĩ, cấp/thu hồi huy hiệu xác minh, chỉnh sửa thông tin và xử lý gộp hồ sơ trùng lặp.

![Admin Artists](screenshots/admin/04_admin_artists.png)

#### 5. Quản lý Album (`/admin/albums`)
- **Chức năng:** Kiểm soát danh sách Album/EP/Single trên hệ thống, năm phát hành, danh sách ca khúc thuộc album và trạng thái xuất bản.

![Admin Albums](screenshots/admin/05_admin_albums.png)

#### 6. Quản lý Thể loại (`/admin/genres`)
- **Chức năng:** Tạo mới, chỉnh sửa tên/màu đại diện, ẩn/hiện và sắp xếp thứ tự hiển thị các thể loại âm nhạc ngoài trang chủ và trang Duyệt.

![Admin Genres](screenshots/admin/06_admin_genres.png)

#### 7. Bố cục Trang chủ & Banner (`/admin/home-layout`)
- **Chức năng:** Tùy biến thứ tự các hàng nội dung trang chủ, cấu hình playlist *"Biên tập viên chọn"* và bật/tắt hiển thị banner nổi bật theo thời gian thực.

![Admin Home Layout](screenshots/admin/07_admin_home_layout.png)

#### 8. Đơn đăng ký Creator (`/admin/creator-applications`)
- **Chức năng:** Xem xét hồ sơ xin cấp quyền Creator mới (và đơn Claim nghệ sĩ), đối chiếu thông tin xác minh và thao tác **Phê duyệt / Từ chối** kèm lý do.

![Admin Creator Applications](screenshots/admin/08_admin_creator_apps.png)

#### 9. Hàng đợi duyệt bài Creator (`/admin/review-queue`)
- **Chức năng:** Màn hình tác nghiệp chuyên biệt hỗ trợ phím tắt `J`/`K` chuyển bài, nghe kiểm tra bản audio, rà soát kiểm tra tự động bản quyền/metadata và nút **Duyệt xuất bản / Yêu cầu sửa / Từ chối** kèm mẫu lý do nhanh.

![Admin Review Queue](screenshots/admin/09_admin_review_queue.png)

#### 10. Danh sách Creator (`/admin/creators`)
- **Chức năng:** Theo dõi các nhà sáng tạo đã được duyệt trên hệ thống, số lượng bài phát hành, tổng lượt nghe và trạng thái hoạt động.

![Admin Creators](screenshots/admin/10_admin_creators.png)

#### 11. Báo cáo nội dung vi phạm (`/admin/reports`)
- **Chức năng:** Bảng tiếp nhận các báo cáo từ người dùng (lỗi audio, sai metadata, nội dung nhạy cảm, vi phạm bản quyền) với bộ lọc trạng thái và công cụ xử lý giữ/gỡ bài hoặc chuyển Creator.

![Admin Reports](screenshots/admin/11_admin_reports.png)

#### 12. Khiếu nại bản quyền DMCA (`/admin/dmca`)
- **Chức năng:** Quản lý hồ sơ khiếu nại DMCA và phản hồi counter-notice, cập nhật tiến trình pháp lý và tạm khóa nội dung tranh chấp.

![Admin DMCA](screenshots/admin/12_admin_dmca.png)

#### 13. Quản lý người dùng (`/admin/users`)
- **Chức năng:** Tra cứu người dùng theo vai trò, trạng thái tài khoản và gói Premium; hỗ trợ xem chi tiết và thao tác khóa/mở khóa hoặc điều chỉnh phân quyền (kèm hộp xác nhận an toàn).

![Admin Users](screenshots/admin/13_admin_users.png)

#### 14. AI Hum Search — Phòng Lab, Nạp Chỉ Mục & Quản Lý Model (`/admin/hum`)
Màn hình tác nghiệp trung tâm cho hệ thống nhận diện giai điệu QBH, gồm 4 phân hệ:

- **14a. Phòng Lab Test Humming (`/admin/hum` · Tab `Test Humming (Demo)`):**
  - Thu âm trực tiếp WAV PCM 16-bit qua AudioWorklet hoặc tải lên file audio (WAV/MP3/FLAC/OGG/M4A), hỗ trợ tiền xử lý (cắt khoảng lặng, lọc dải thông 65–3500 Hz, giảm nhiễu nền).
  - Cho phép chuyển trực tiếp **Kho bài hát tìm kiếm** giữa **Catalog DB MongoDB (531 bài)** và **Thư viện MP3 Demo (257 bài)**, chọn model để test kèm nút 1-chạm **Chọn bản tốt nhất (`QBH v8`)**, chọn chế độ so khớp (`2 Phase: Model AI Top K → DTW`, `1 Phase Embedding`, `Hybrid RRF`, `CNN Stage 4/5`) và chạy **Self-test bằng MP3 gốc** để đối chiếu Top-1/Top-5 kèm audio preview tại đúng đoạn khớp.

![Admin Hum Lab](screenshots/admin/14_admin_hum.png)

- **14b. Nạp & Tích chọn bài hát (`/admin/hum` · Tab `Nạp & Tích chọn bài hát`):**
  - Chuyển đổi quản lý chỉ mục giữa **Catalog Sonara MongoDB (531 bài Cloudinary — tự động tải audio MP3 về thư mục `catalog_library/` khi nạp)** và **Thư viện MP3 Demo (257 bài)**.
  - Hỗ trợ nạp nhanh theo số lượng (`50 / 100 / 200 / 300 bài`) từ vị trí `#STT` bất kỳ, nạp tiếp nối từ bài chưa nạp (`#301, #302...`), nạp theo dải `#từ–#đến`, nhảy tới `#STT`, tích chọn từng dòng hoặc giữ `Shift` chọn hàng loạt, và upload thêm file audio mới.

![Admin Hum Batch Indexing](screenshots/admin/14b_admin_hum_indexing.png)

- **14c. Quản lý & Chọn Model AI hệ thống (`/admin/hum` · Tab `Model AI hệ thống`):**
  - Cấu hình đồng bộ cho cả Người nghe và Admin: Model mặc định toàn hệ thống, Chế độ so khớp mặc định, `Cascade Top K` (`20 / 40`) và Kho bài hát mặc định (`Catalog DB MongoDB` hoặc `Thư viện MP3 Demo`), kèm nút 1-chạm **Chọn model tốt nhất (`QBH v8 · HumTrans Finetuned`)**.
  - Liệt kê các checkpoint thực tế có trong thư mục `checkpoints/` (tự động đồng bộ & lọc bỏ bản trùng SHA-256 / không tồn tại), hỗ trợ thêm model mới (upload `.pt/.pth/.zip`), sửa metadata/metrics, kích hoạt hoặc xóa, cùng bảng theo dõi 6 module `CNN Reranker`.

![Admin Hum Models](screenshots/admin/14c_admin_hum_models.png)

- **14d. Giám sát & Truy vấn lỗi (`/admin/hum` · Tab `Giám sát & Lỗi`):**
  - Theo dõi danh sách các truy vấn nhận diện thất bại hoặc được đánh dấu sai từ cả Người nghe và Phòng Lab Admin (nguồn, chế độ so khớp, model, độ khớp và thời gian).

![Admin Hum Monitoring](screenshots/admin/14d_admin_hum_monitoring.png)

#### 15. Nguồn dữ liệu Catalog (`/admin/ingestion`)
- **Chức năng:** Giám sát các trình đồng bộ dữ liệu ngoài (Cloudinary, Spotify, MusicBrainz, Archive, YouTube), trạng thái lần chạy gần nhất, số bản ghi và nút chạy đồng bộ lại.

![Admin Ingestion](screenshots/admin/15_admin_ingestion.png)

#### 16. Kiểm tra chất lượng Audio (`/admin/audio-health`)
- **Chức năng:** Phát hiện các bản thu gặp sự cố kỹ thuật (mất liên kết stream, bitrate thấp, thiếu thời lượng, nhiễu audio) phân theo mức độ nghiêm trọng để xử lý hàng loạt.

![Admin Audio Health](screenshots/admin/16_admin_audio_health.png)

#### 17. Kinh doanh — Premium, Giao dịch & Mã giảm giá (`/admin/business`)
- **Chức năng:** Quản trị bảng giá các gói Premium, danh sách giao dịch thanh toán VNPay/MoMo/Thẻ kèm hoàn tiền và tạo/bật/tắt mã khuyến mãi.

![Admin Business](screenshots/admin/17_admin_business.png)

#### 18. Nhật ký thao tác hệ thống (`/admin/audit-logs`)
- **Chức năng:** Ghi vết chi tiết mọi hành động quản trị (Ai thực hiện, hành động gì, đối tượng nào, thời gian cụ thể), phục vụ truy xuất và kiểm toán an toàn hệ thống.

![Admin Audit Logs](screenshots/admin/18_admin_audit_logs.png)

#### 19. Cờ tính năng — Feature Flags (`/admin/feature-flags`)
- **Chức năng:** Công tắc bật/tắt tức thì các phân hệ trọng yếu (Hum Search, Gói Premium, Podcast, Nhập nhạc, Creator Upload...) mà không cần triển khai lại mã nguồn.

![Admin Feature Flags](screenshots/admin/19_admin_feature_flags.png)

#### 20. Quản trị viên & Phân quyền RBAC (`/admin/rbac`)
- **Chức năng:** Quản lý tài khoản điều hành nội bộ, gán vai trò chi tiết (`Super Admin`, `Moderator`, `Content Reviewer`) và ma trận quyền truy cập theo từng phân hệ.

![Admin RBAC](screenshots/admin/20_admin_rbac.png)

#### 21. Trạng thái hạ tầng hệ thống (`/admin/system`)
- **Chức năng:** Theo dõi sức khỏe dịch vụ Backend API, kết nối MongoDB Atlas, bộ nhớ, dịch vụ QBH Python và hàng đợi tác vụ.

![Admin System](screenshots/admin/21_admin_system.png)

#### 22. Tài khoản quản trị cá nhân (`/admin/account`)
- **Chức năng:** Quản lý thông tin tài khoản Admin đang đăng nhập, đổi mật khẩu, cấu hình bảo mật 2FA và quản lý các phiên đăng nhập đang hoạt động.

![Admin Account](screenshots/admin/22_admin_account.png)

---

## 6. Kiểm thử tự động

- **Python QBH Engine syntax check:**
  ```bash
- **Python QBH AI (runtime + ML training) checks:**
  ```bash
  cd qbh_ai && python -m unittest discover -s tests -v
  ```
  ```
- **Backend syntax & startup check:**
  ```bash
  cd Backend && npm test
  ```
- **Frontend Web unit, player & workspace tests + lint + production build:**
  ```bash
  cd Frontend/website
  npm run lint
  npm test
  npm run build
  ```
