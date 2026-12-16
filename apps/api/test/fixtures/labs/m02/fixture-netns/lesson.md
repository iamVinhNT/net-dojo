# Nối network namespace qua veth

Trên node `host` và `red`, hãy tạo một cặp `veth` và cấu hình địa chỉ IP để hai namespace kết nối được với nhau.

## Yêu cầu

1. Trên `host`: tạo cặp veth `veth-host` và `veth-red`, đưa `veth-red` vào namespace `red`.
2. Gán `10.20.0.1/24` cho `veth-host` trên `host` và `10.20.0.2/24` cho `veth-red` trên `red`.
3. Bật `UP` cả hai đầu và `lo` trong `red`.
