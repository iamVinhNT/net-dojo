# Định tuyến Gateway API và kiểm soát truy cập bằng NetworkPolicy

## 1. Kiến thức nền tảng

Trong Kubernetes, **Gateway API** là chuẩn hiện đại để định tuyến lưu lượng HTTP/TCP từ bên ngoài (hoặc giữa các dịch vụ) vào các Service backend, thay thế dần cho tài nguyên `Ingress` truyền thống. Lưu ý rằng dự án `ingress-nginx` trước đây đã được cộng đồng Kubernetes cho nghỉ hưu (retired) và lưu trữ (archived) từ tháng 3/2026, không còn bản vá bảo mật mới; Kubernetes SIG Network khuyến nghị chuyển sang Gateway API.

Các thành phần chính trong bài lab này:

1. **GatewayClass**: định nghĩa bộ điều khiển (controller) sẽ thực thi Gateway — ở đây là `eg` trỏ tới Envoy Gateway (`gateway.envoyproxy.io/gatewayclass-controller`).
2. **EnvoyProxy**: tài nguyên tùy biến hạ tầng của Envoy Gateway. Mặc định Envoy Gateway tạo Service kiểu `LoadBalancer` (khiến `kube-proxy` mở NodePort trên mọi node); trong cụm cục bộ, ta cấu hình `envoyService.type: ClusterIP` và gắn qua `parametersRef`.
3. **Gateway**: khai báo điểm tiếp nhận lưu lượng (listener HTTP cổng 80). Envoy Gateway sẽ tự động tạo Pod proxy và Service tương ứng trong namespace `envoy-gateway-system`.
4. **HTTPRoute**: định nghĩa luật định tuyến tầng 7 (khớp `hostnames`, `path`, rewrite đường dẫn nếu cần) rồi chuyển tới `backendRefs` (`web-svc`).
5. **NetworkPolicy**: tường lửa tầng 3/4 cho Pod do CNI (`kindnet`) thực thi. Mặc định mọi Pod đều nhận lưu lượng từ mọi nguồn; khi có ít nhất một `NetworkPolicy` chọn Pod đó với `policyTypes: [Ingress]`, mọi kết nối không khớp luật `ingress` đều bị chặn. Vì Envoy proxy chạy trong namespace `envoy-gateway-system`, luật `ingress` cần cho phép cả nguồn từ `envoy-gateway-system` lẫn Pod hợp lệ trong namespace hiện tại.

## 2. Cách quan sát

Trong terminal `workstation`, kiểm tra các tài nguyên đã dựng sẵn trong `lab-gw-netpol` và trạng thái của Envoy Gateway:

```sh
kubectl -n lab-gw-netpol get pods --show-labels
kubectl -n lab-gw-netpol get svc web-svc
kubectl get gatewayclass eg
kubectl -n envoy-gateway-system get pods
```

Hiện tại `client-allowed`, `client-blocked`, `client-other` (Pod không có nhãn `access`) và `outsider` (Pod ở namespace `lab-gw-netpol-out`) đều gọi thẳng được backend `web-svc`, và chưa có `Gateway`, `HTTPRoute` hay `NetworkPolicy` nào.

## 3. Nhiệm vụ

Trong namespace `lab-gw-netpol`:

1. Tạo `EnvoyProxy` tên `clusterip-proxy` đặt `spec.provider.type: Kubernetes` và `spec.provider.kubernetes.envoyService.type: ClusterIP`.
2. Tạo `Gateway` tên `web-gw` dùng `gatewayClassName: eg`, gắn `spec.infrastructure.parametersRef` tới `EnvoyProxy` `clusterip-proxy`, mở listener HTTP cổng 80.
3. Tạo `HTTPRoute` gắn vào `web-gw` với:
   - `hostnames`: `["app.example"]`
   - Khớp `PathPrefix` `/app`, dùng filter `URLRewrite` (`ReplacePrefixMatch` sang `/`), chuyển tiếp tới `web-svc` cổng 80.
4. Tạo `NetworkPolicy` chọn các Pod `app: web` (`policyTypes: [Ingress]`), chỉ cho phép kết nối tới TCP cổng 80 từ:
   - Pod có nhãn `access: allowed` trong `lab-gw-netpol`;
   - Pod Envoy proxy của `web-gw` trong namespace `envoy-gateway-system` (dùng `namespaceSelector` với `kubernetes.io/metadata.name: envoy-gateway-system` kết hợp `podSelector` với `gateway.envoyproxy.io/owning-gateway-name: web-gw`).

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-gw-netpol get gateway web-gw
PROXY_SVC=$(kubectl -n envoy-gateway-system get svc -l gateway.envoyproxy.io/owning-gateway-name=web-gw,gateway.envoyproxy.io/owning-gateway-namespace=lab-gw-netpol -o jsonpath='{.items[0].metadata.name}')
kubectl -n envoy-gateway-system get svc "$PROXY_SVC"
kubectl -n lab-gw-netpol exec client-allowed -- wget -qO- -T 3 --header="Host: app.example" "http://${PROXY_SVC}.envoy-gateway-system.svc.cluster.local/app"
kubectl -n lab-gw-netpol exec client-allowed -- wget -qO- -T 3 http://web-svc/
kubectl -n lab-gw-netpol exec client-blocked -- wget -qO- -T 3 http://web-svc/
kubectl -n lab-gw-netpol exec client-other -- wget -qO- -T 3 http://web-svc/
kubectl -n lab-gw-netpol-out exec outsider -- wget -qO- -T 3 http://web-svc.lab-gw-netpol.svc.cluster.local/
```

Kết quả mong đợi: Service của Envoy proxy có kiểu `ClusterIP`; `client-allowed` gọi qua Gateway (`Host: app.example`, `/app`) và gọi `web-svc` đều trả về `Welcome to nginx!`; `client-blocked`, `client-other` và `outsider` gọi backend đều bị timeout.

## Nguồn

- Kubernetes Gateway API — HTTP Routing: https://gateway-api.sigs.k8s.io/guides/user-guides/http-routing/
- Kubernetes Gateway API — HTTP Redirects and Rewrites (`URLRewrite`): https://gateway-api.sigs.k8s.io/guides/user-guides/http-redirect-rewrite/
- Envoy Gateway Documentation: https://gateway.envoyproxy.io/docs/
- Envoy Gateway Docs — Customize EnvoyProxy (`parametersRef`): https://gateway.envoyproxy.io/docs/tasks/operations/customize-envoyproxy/
- Envoy Gateway API Reference — `KubernetesServiceSpec` (`envoyService.type`): https://gateway.envoyproxy.io/docs/api/extension_types/#kubernetesservicespec
- Kubernetes Docs — Network Policies: https://kubernetes.io/docs/concepts/services-networking/network-policies/
- Kubernetes Docs — Ingress: https://kubernetes.io/docs/concepts/services-networking/ingress/
- Kubernetes Blog — Ingress NGINX Retirement: https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/
