# change-log/

Mỗi thay đổi có ý nghĩa một file. `CHANGELOG.md` ở gốc là bản tóm tắt; file ở đây là chi tiết.

## Khi nào ghi

- Ghi: thêm hoặc đổi tính năng, schema lab hay topology, loại check, hợp đồng API, bất biến trong `AGENTS.md`, quyết định trong `context/open-decisions.md`, cấu hình agent.
- Không ghi: sửa chính tả, định dạng, thay đổi không ảnh hưởng hành vi hay quy tắc.

## Cách ghi

1. Tạo `change-log/YYYY-MM-DD-HHmm-<slug>.md` (giờ địa phương, slug chữ thường không dấu, nối bằng gạch ngang).
2. Thêm một dòng vào `[Unreleased]` của `CHANGELOG.md`, nhóm `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` hoặc `Security`, trỏ tới file chi tiết.

## Mẫu

```markdown
# <Tiêu đề ngắn>

Ngày: YYYY-MM-DD HH:mm
Loại: Added | Changed | Deprecated | Removed | Fixed | Security
Tác giả: <người hoặc agent>

## Tóm tắt
<1-3 câu: đổi gì và vì sao.>

## File
- `đường/dẫn`: đổi gì

## Tác động
<Hành vi, hợp đồng, schema, quyết định bị ảnh hưởng. Ghi "không có" nếu không.>

## Kiểm chứng
<Lệnh đã chạy và kết quả thật. Bước bỏ qua nêu rõ.>
```
