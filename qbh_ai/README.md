# Sonara — bản demo độc lập

Tìm bài hát bằng humming, chạy trên máy cá nhân với giao diện đỏ–trắng.
Bốn chế độ: Model v3, Giai điệu, Kết hợp và **Model v3 Top K → Giai điệu DTW**.

Trong chế độ Top K, lượt đầu chọn tối đa 20 bài. Nếu chưa thấy bài đúng, nhấn **Tìm lại với K = 40** dưới kết quả để dùng lại bản thu và mở rộng danh sách ứng viên.
Model chọn tối đa K bài rồi DTW xếp hạng lại; K lớn hơn thư viện sẽ xét toàn bộ bài.
Giao diện hiển thị 5 gợi ý ban đầu và có nút xem tới Top 20. Với cascade, mục Top 20 trước khi xếp hạng lại hiển thị riêng shortlist của model. API hỗ trợ header `X-Cascade-K`; bỏ qua header sẽ dùng 20.

## Clone và chạy trên Windows

Cần **Python 64-bit 3.10–3.12** (khuyên dùng 3.12, có Python Launcher hoặc thêm Python vào PATH), Internet khi cài lần đầu và trình duyệt Chrome/Edge.
Không cần Codex, Kaggle, Node.js, GPU, Demucs hay cài FFmpeg riêng.

1. `git clone <URL-repository>` và mở thư mục vừa clone.
2. Chạy **Install_Dependencies.bat** một lần. Bộ cài tạo `.venv`, cài PyTorch CPU cùng các thư viện âm thanh và kiểm tra trọng số model.
3. Giải nén dữ liệu nhận riêng thành `library/` và `stems/` như bên dưới.
4. Chạy **Start_Demo.bat**, mở **http://127.0.0.1:7860**.

Những lần sau chỉ cần Start_Demo.bat. Dừng bằng Stop_Demo.bat hoặc Ctrl+C.
Không cần train lại hoặc tải thêm checkpoint: Git đã chứa model v3 chỉ dùng cho suy luận.
Nếu chưa có dữ liệu, demo vẫn mở được; có thể thêm nhạc bằng nút **Thêm bài hát**.
Lần đầu với thư viện mới cần tạo cache đặc trưng; những lần sau dùng lại cache.
Bộ cài không giữ cache tải của pip để tránh lưu thêm bản sao các wheel lớn.

Nếu Python ở vị trí riêng, đặt biến môi trường `SONARA_PYTHON` thành đường dẫn tới `python.exe` trước khi chạy bộ cài.
Có thể chạy `Install_Dependencies.bat --no-pause` khi kiểm tra tự động.

## Hai thư mục gửi riêng

Giữ đúng cấu trúc, không thêm một cấp `library/library` hoặc `stems/stems`:

```text
thu-muc-vua-clone/
├── Start_Demo.bat
├── checkpoints/
│   └── qbh_v3_inference.pt       # có sẵn trong Git
├── library/                    # nhận qua ZIP riêng
│   ├── Bai hat A.mp3
│   └── Bai hat B.mp3
└── stems/                      # output của Prepare_Vocals / Prepare_VocalGPU
    └── <sha256-cua-file-nhac>/
        ├── vocals.wav
        └── stem.json
```

- **`library/`**: gửi toàn bộ nhạc gốc. Bài Color Your Night trước đây nằm ở gốc demo cũng đã được đưa vào thư mục này.
- **`stems/`**: gửi toàn bộ thư mục, gồm cả WAV lẫn JSON và tên thư mục hash. Không cần gửi thư viện Demucs/ONNX hay model tách vocal.
- Nhạc gốc cần giữ nguyên byte; đổi định dạng hoặc encode lại sẽ đổi hash và không khớp vocal đã chuẩn bị.
- Khi thiếu vocal, vẫn tìm được bằng model và giai điệu bản phối. Vocal tham gia đầy đủ khi toàn thư viện đã có stem hợp lệ.

**Tùy chọn để mở nhanh:** gửi thêm `.cache/embeddings/` và `.cache/melody/`.
Đây là đặc trưng đã tính, không bắt buộc; demo tự dựng lại nếu thiếu hoặc không khớp phiên bản.
Không cần gửi `.venv/`, cache pip/Numba, `.vendor/`, `mesh/` hoặc `feedback/`.

## Phần được đưa vào Git

Chỉ có code runtime, `static/`, bộ cài/khởi động, tài liệu này và
`checkpoints/qbh_v3_inference.pt` (khoảng 38 MiB).
Checkpoint giữ nguyên 265 tensor backbone đã train; bỏ optimizer, lịch sử train và các head không dùng khi suy luận.
Đây là file Git thông thường, không cần Git LFS hoặc tải trọng số thủ công.

`.gitignore` dùng danh sách cho phép để tránh thêm nhầm dữ liệu và môi trường vào repository.
Khi thêm file source mới, bổ sung tên file vào danh sách cho phép trước khi `git add`.

`mesh/` chỉ còn checkpoint gốc và các công cụ/tài liệu phát triển nhỏ; các bộ thư viện và cache cài đặt cũ đã được xóa. Thư mục này không nằm trong Git.
Hai ZIP nhạc/vocal cũng không nằm trong Git.

## Quyền riêng tư và kiểm tra

Audio tìm kiếm xử lý trên localhost. Chỉ khi nhấn **Lưu audio và nhãn đúng**,
audio và nhãn mới được ghi vào `feedback/`; không tự huấn luyện lại model.
Điểm xếp hạng không phải xác suất chắc chắn tìm đúng.

Kiểm tra lại môi trường sau khi cài:

```powershell
.venv\Scripts\python.exe install_dependencies.py --verify
```

Kết quả cài đặt nằm tại `.cache/installation.json` và được bỏ qua bởi Git.

### Chọn model AI

Chọn `qbh_v3_inference.pt` hoặc `qbh_final_v6_1_best.pth` trong ô **Model AI** trước khi tìm. Lần đầu chuyển cần lập chỉ mục riêng; các lần sau tái sử dụng cache theo hash checkpoint. Top K và cách so khớp được giữ nguyên. V6.1 dùng CQT floor -80 dB và điểm 0.5 MaxMean + 0.5 global max theo run_contract. Các head domain/LAC chỉ phục vụ training. Nếu nạp thất bại, server giữ model đang hoạt động. API: POST `/api/model` với JSON `{"model":"qbh_final_v6_1_best.pth"}`.

Model **QBH v6.2**: chọn `qbh_final_v6_2_best.pth` trong ô Model AI. Hỗ trợ cả embedding, melody, hybrid và cascade với Top K tùy chọn. Theo run_contract, v6.2 dùng CQT floor -80 dB và điểm 0.75 Local MaxMean + 0.25 Global max; v6.1 giữ điểm 0.5/0.5. Cache embedding được tách bằng hash từng checkpoint. Lần đầu dùng model mới cần lập chỉ mục riêng.

### Xếp hạng bằng CNN

Đặt output Kaggle `cnn.zip` trong thư mục `checkpoints` cùng checkpoint v6.2 tương thích. Khởi động lại demo, chọn v6.2 rồi chọn **Model v6.2 Top K → CNN**. Lượt đầu dùng K = 20, nút tìm lại dùng K = 40. Đoạn nghe thử là cửa sổ được CNN chấm cao nhất. Lượt đầu có thể chậm do tạo cache cửa sổ cho các bài ứng viên trong `.cache/cnn_frames`. Có thể gửi riêng `cnn.zip` khi chia sẻ demo.

Demo ưu tiên v6.2 khi có checkpoint tương ứng. Với `checkpoints/cnn_res.zip`, chọn **Model v6.2 Top K → CNN Residual**. CNN và CNN Residual dùng chung cache cửa sổ khi checkpoint encoder và bước cửa sổ giống nhau. `--prepare-cnn` chuẩn bị cache cho cả hai cấu hình.

**CNN Residual · 6 đoạn đa dạng** ưu tiên điểm cosine cao và trừ 0,15 × mức IoU lớn nhất với đoạn đã chọn. **CNN Residual · 6 đoạn đa dạng + RRF** dùng cùng các đoạn và cộng điểm nghịch đảo thứ hạng v6.2 và CNN với trọng số bằng nhau và hằng số RRF 10. CNN vẫn chọn cửa sổ nghe thử. Hai chế độ dùng cache hiện có, tìm K = 20 rồi cho phép thử lại K = 40.

**CNN Hard Negatives** dùng trọng số epoch cuối trong `checkpoints/cnn_hard_negatives.zip` để đối chiếu với CNN Residual. Với ZIP hiện tại, validation chọn epoch 0 (trọng số Residual ban đầu), vì vậy chế độ này là thử nghiệm epoch 5. Chế độ dùng số cửa sổ và hệ số giảm chồng lấn ghi trong checkpoint.

**CNN Stage 4 · hai kênh** nạp checkpoint tốt nhất từ `checkpoints/cnn_stage4.zip` khi chọn v6.2. Stage 4 dùng đặc trưng đầu ra cuối và block giữa ghi trong checkpoint. Cache hai kênh dùng khóa riêng; chạy `run_demo.py --prepare-cnn` để chuẩn bị trước.
