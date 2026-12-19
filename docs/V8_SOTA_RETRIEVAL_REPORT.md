# Báo cáo Kiến trúc Retrieval V8 SOTA (`v8_sota`): Quy trình xử lý, Hạn chế & Hướng cải thiện

![Sơ đồ luồng xử lý Retrieval V8 SOTA](./ieee_sonara_v8_sota_pipeline.png)

---

## 1. Cách xử lý Retrieval hiện tại (`v8_sota`)

Luồng truy xuất mới nhất được cài đặt trong [engine.py](../qbh_engine/engine.py) và [scalable_index_v8.py](../qbh_engine/scalable_index_v8.py), chia làm **5 bước chính**:

### Bước 1: Tiếp nhận & Tiền xử lý Audio (`Chunking & CQT`)
- Đầu vào là file thu âm/humming mono tại tần số lấy mẫu **`16,000 Hz`**.
- Âm thanh được cắt thành các cửa sổ trượt (sliding chunks) dài **`10s`**, bước nhảy **`3s`** (`final_anchored_window = True`).
- Trích xuất đặc trưng phổ **CQT** (`CQTExtractor`): **`96 bins × 83 frames`**, `cqt_hop = 0.04s`, `cqt_mean = 3`, ngưỡng sàn **`floor_db = -80.0 dB`**.

### Bước 2: Tăng cường đa cao độ khi suy luận (`Multi-Key Pitch-Shift TTA`)
- Hàm `_shift_cqt_semitones` dịch trực tiếp phổ CQT theo **`3` mức bán cung: `(-1, 0, +1)`** để xử lý tình trạng người dùng hát lệch tông nhẹ so với bản gốc.

### Bước 3: Mã hóa đặc trưng (`Conformer V8 Encoder`)
- Sử dụng checkpoint fine-tuned trên miền humming (`qbh_final_v8_finetune_best.pth`, `dim = 256`, `input_layer = conv2d2`, `local_frames = 41`).
- Mỗi nhánh TTA được đưa qua `encode_cqt_list` tạo ra 2 loại vector chuẩn hóa L2:
  - **Global Chunk Embeddings ($q_g$)**: kích thước $N_q \times 256$ (lưu trong RAM/FAISS).
  - **Local Frame Embeddings ($q_l$)**: kích thước $(N_q \times 41) \times 256$ (chỉ dùng cho rerank chi tiết).

### Bước 4: Truy xuất 2 chặng (`Two-Stage Scalable Retrieval`)
1. **Chặng 1 — FAISS Coarse Search (`stage1_candidates_multi_shift`)**:
   - Kho dưới `1,000` bài: dùng **`faiss.IndexFlatIP`** (tìm chính xác theo inner product / cosine).
   - Kho từ `1,000` bài trở lên (`V8_HNSW_SONG_THRESHOLD = 1000`): chuyển sang **`faiss.IndexHNSWFlat`** (`M = 32`, `efConstruction = 128`, `efSearch = 96`) trên toàn bộ Global Chunks (`115.6 MB` RAM cho `118,386` chunks ở mốc 10,000 bài).
   - Lấy giá trị lớn nhất qua cả 3 shift `(-1, 0, +1)` để lọc ra **Top-200 bài hát ứng viên** (`V8_SHORTLIST_K = 200`) kèm shift tốt nhất (`best_sh`) của từng bài.
2. **Chặng 2 — Fine Diagonal Shingle Rerank (`score_v8_pair_fast` + `float16 Memmap`)**:
   - Local Frame của kho nhạc được lưu dưới dạng **`float16` `.npy` memmap** trên ổ đĩa (`local_fp16/<song_id>.npy`) thay vì giữ toàn bộ trong RAM.
   - Trên CPU, dùng `ThreadPoolExecutor` (tối đa 6 luồng) để đọc memmap và chấm Top-200 ứng viên:
     - **Top `1–40`**: chạy lại đủ cả 3 shift `(-1, 0, +1)`.
     - **Top `41–200`**: chỉ chạy theo `best_sh` đã chọn ở Chặng 1.
   - Tính ma trận tương đồng frame $S_{\text{sim}} = q_l \cdot r_l^\top$, rút trích:
     - `q85`: trung bình Top-85% giá trị max theo từng frame query.
     - `diag_shingle`: trung bình trượt đường chéo đa tốc độ (`slopes = [1.0, 0.8, 1.25]`) với độ dài shingle `L = (8, 16)` (`0.60 * L8 + 0.40 * L16`), lấy trung bình Top-80% vị trí query.
     - `fused_diag = 0.50 * q85 + 0.30 * diag_shingle + 0.20 * global_max`.
     - **Điểm cuối cùng**:
       $$S_{\text{v8}} = 0.70 \cdot \text{diag\_shingle} + 0.30 \cdot \text{fused\_diag}$$

### Bước 5: Trả kết quả (`Top-K Predictions`)
- Sắp xếp các bài hát giảm dần theo $S_{\text{v8}}$, trả về danh sách Top-$K$ kèm vị trí khớp thời gian ước lượng (`match_start`, tính bằng giây) dựa trên tọa độ khung khớp cao nhất của Diagonal Shingle.

---

## 2. Những điểm còn hạn chế (dựa trên code & kết quả đo thực nghiệm)

### A. Hạn chế về Tốc độ & Tài nguyên
1. **Chặng 2 chiếm hơn 90% tổng thời gian xử lý (`E2E Latency`)**:
   - Theo bảng đo trên GPU T4 ([exp_retrieval_latency_breakdown.csv](../../../V8_scalability/QBH_SCALABILITY_DIAGNOSIS_RESULTS.zip)): ở `K = 200`, bước `CQT` (`8.53 ms`), `Encode 3-TTA` (`53.6 ms`) và `FAISS Stage 1` (`9.59–12.11 ms`) đều rất nhanh, nhưng **Stage 2 (`Memmap IO + Rerank`)** mất **`2,218 ms`** (kho 348 bài) và **`1,386 ms`** (kho 10,000 bài).
   - Trên CPU với nhạc thương mại/MP3 dài 3–4 phút (~65–85 chunks, ~2,700–3,500 local frames/bài), việc phải chạy `40 × 3 + 160 × 1 = 280` phép nhân ma trận lớn `ql_f32 @ ref_f32.T` kèm ép kiểu `float16 -> float32` khiến độ trễ thực tế bị đội lên đáng kể (có thể chạm ngưỡng timeout mặc định của dev proxy ~30s nếu chạy tuần tự/CPU tải cao).
2. **Stage 2 đang nhân toàn bộ frame của cả bài hát**:
   - Trong `score_v8_pair_fast`, dù đã có ma trận global chunk `g_sims`, hệ thống vẫn nhân toàn bộ `Tr = Nref * 41` local frames của bài hát thay vì chỉ xét các vùng chunk tiềm năng.
3. **Vòng lặp Python thu thập kết quả FAISS ở Chặng 1**:
   - Khi số chunk lớn (`k_chunks` lên đến `25,000`), vòng lặp `for` Python duyệt từng cặp `(sc, c_idx)` trong `stage1_candidates_multi_shift` tạo thêm chi phí CPU không cần thiết.

### B. Hạn chế về Độ chính xác
1. **Tụt mạnh với Query dài `> 15s`** ([exp_e_query_duration.csv](../../../V8_scalability/exp_e_query_duration.csv)):
   - Ở kho `348` bài: query ngắn `<= 10s` (963 câu) đạt **MRR `0.8006`** (`Stage1 R@50 = 94.81%`), nhưng query `> 15s` (92 câu) rớt xuống **`0.5002`** (`Stage1 R@50 = 76.09%`).
   - Ở kho `10,000` bài: query `<= 10s` đạt **`0.6559`**, còn `> 15s` chỉ còn **`0.4117`** (`Stage1 R@50 = 58.70%`).
   - Nguyên nhân chính: câu hát dài dễ bị trôi tông (key drift), trôi nhịp (tempo drift), hoặc dính khoảng lặng/đoạn hát lỗi ở một số chunk.
2. **Độ chính xác giảm khi mở rộng kho lên 1,000–10,000 bài (`Domain / Imposter Gap`)**:
   - Theo [step0_diagnostic_curve.csv](../../../V8_scalability/QBH_SCALABILITY_DIAGNOSIS_RESULTS.zip), dù `Stage1 R@200` đạt `90.59%` ở 10,000 bài và `Oracle MRR` (có đáp án đúng trong shortlist) chỉ là **`0.6213`**, nhưng E2E MRR thực tế rớt từ **`0.7453` (348 bài) → `0.6184` (10,000 bài)**.
   - Điều này chứng tỏ Chặng 1 gần như không phải nút thắt chính nữa (`E2E 0.6184` sát trần `Oracle 0.6213`), mà bản thân mô hình Conformer V8 bị các bài imposter ngoài tập train chen lên top ở Chặng 2.
3. **Kho nhạc thật chưa tách Vocal hoàn chỉnh**:
   - Trích xuất CQT trực tiếp trên bản phối full-band (có trống, bass, nhạc đệm dày) khiến đặc trưng khác với tiếng hum đơn âm.
4. **Các tinh chỉnh hậu xử lý đơn lẻ gần như bão hòa**:
   - Mở rộng TTA lên `(-2..+2)` chỉ tăng MRR 10k từ `0.6141 → 0.6160` nhưng tăng thời gian encode `49.94 ms → 83.13 ms`; lên `(-4..+4)` tụt về `0.6129`.
   - `LocalVote` Stage 1 (Union với Global) ở 10k bài (`K=200`) chỉ nhích `0.6184 → 0.6189`.
   - Hubness `B1 BG-CSLS` có ích ở kho 348 bài (`0.7453 → 0.7555` với `alpha* = 0.8`), nhưng ở kho 1k–10k có imposter FMA khác phân phối thì `alpha* = 0.0` (không cải thiện).

---

## 3. Đề xuất hướng cải thiện

### Nhóm 1: Tối ưu Tốc độ ngay (ít rủi ro, giữ nguyên model V8)
1. **Giảm `V8_SHORTLIST_K` theo quy mô kho / chế độ chạy (`100` hoặc `50` thay vì `200`)**:
   - Ở `348` bài: `K = 100` đạt **`0.7443`** vs `K = 200` là **`0.7453`** (chênh `0.0010`); `K = 50` đạt **`0.7433`** nhưng E2E p50 giảm **gần 3×** (`2,289.21 ms → 760.83 ms`).
   - Ở `10,000` bài: `K = 100` đạt **`0.6170`** vs `K = 200` là **`0.6184`** (chênh `0.0014`), E2E p50 giảm **2.5×** (`1,463.98 ms → 581.04 ms`).
2. **Thu hẹp multi-shift ở Chặng 2 từ Top-40 xuống Top 10–15**:
   - Chỉ chấm đủ 3 shift cho Top 10–15 bài đầu sát nút nhất, các bài còn lại dùng `best_sh` từ Chặng 1, cắt giảm ~35–40% số lần nhân ma trận local frame.
3. **Lọc vùng chunk trước khi tính ma trận Local (`Chunk-level Pruning`) & Batch GPU**:
   - Tận dụng `g_sims` để chỉ trích và nhân `local_embeddings` quanh Top-$M$ chunk có điểm global cao nhất (kèm chunk lân cận), tránh nhân toàn bộ 3,000+ frame của bài hát dài.
   - Vector hóa bước gom `song_best` sau FAISS bằng NumPy (`np.maximum.at`) và batch Stage 2 trên GPU khi triển khai server có CUDA.

### Nhóm 2: Cải thiện Độ chính xác thực chất (cho bản cập nhật tiếp theo / V9)
1. **Tiền xử lý riêng cho Query dài `> 15s`**:
   - Thêm bước cắt khoảng lặng (VAD / energy trim) loại bỏ đoạn nhiễu hoặc im lặng trước khi chunking.
   - Với query dài, kết hợp điểm nhất quán giữa nhiều chunk liên tiếp thay vì chỉ phụ thuộc `max` của 1 chunk ở Stage 1, và cho phép chọn shift độc lập theo từng đoạn ngắn để chống trôi tông (key drift).
2. **Tách Vocal offline khi nạp bài hát vào kho (`Vocal Stem Indexing`)**:
   - Chạy mô hình tách vocal (như Demucs/BS-Roformer) một lần lúc index kho nhạc để trích embedding từ track giọng hát sạch, giảm nhiễu nhạc nền mà không làm tăng độ trễ lúc tìm kiếm.
3. **Huấn luyện V9 với Hard Negative Mining & Dữ liệu Hum thật (`Feedback Loop`)**:
   - Thu thập query hum thật và lựa chọn đúng/sai từ người dùng trên web (qua `FeedbackStore`), kết hợp **Hard Negative Mining** từ các bài imposter hay chen nhầm lên top ở kho lớn (1k–10k bài) để nâng trần `Oracle MRR`.
