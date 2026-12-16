# Tạo network namespace và kết nối qua veth

Trên node `host`, hãy tự tạo một network namespace tên `red` và nối nó với `host` bằng một cặp `veth`.

## Yêu cầu

1. Tạo namespace `red` (`ip netns add red`).
2. Tạo cặp veth `veth-host` và `veth-red`, đưa `veth-red` vào namespace `red`.
3. Gán `10.20.0.1/24` cho `veth-host`, `10.20.0.2/24` cho `veth-red`, bật `UP` các giao diện và `lo` trong `red`.
