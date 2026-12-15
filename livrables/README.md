# livrables/

Sản phẩm agent tạo ra mà chưa được duyệt: báo cáo review, báo cáo bàn giao, bản nháp. Kiến thức đầu vào ở `context/`; spec và kế hoạch đã duyệt ở `docs/`.

- Thư mục con theo loại: `reviews/`, `reports/`, thêm `drafts/` khi cần.
- Tên file: `YYYY-MM-DD-<slug>.md`.
- Mỗi file mở đầu bằng:

```text
Status: draft | awaiting review | approved | superseded by <file>
Author: <agent hoặc người>
Basis: <spec, AC, file context/ đã dùng>
```

- Không xóa livrable cũ; đánh dấu `superseded by`.
- Phát hiện mới hoặc quyết định đã chốt thì cập nhật `context/`, không chỉ ghi ở đây.
