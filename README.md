# AraWMS – Hệ thống Quản lý Kho Thời trang AraStore

AraWMS (AraStore Warehouse Management System) là ứng dụng web quản lý kho và vận hành cho cửa hàng thời trang AraStore. Hệ thống quản lý toàn bộ luồng từ nhập nguyên vật liệu (vải cuộn, phụ liệu), kiểm định kỹ thuật may, nhập kho thành phẩm, cất hàng theo vị trí Zone/Rack/Shelf, kiểm kê, bán hàng qua Facebook Messenger, đóng gói có quay video, bàn giao vận chuyển GHN, xử lý hoàn trả, đến đối soát COD và báo cáo cho chủ cửa hàng.

Kho mã nguồn gồm hai ứng dụng chạy song song:

| Thư mục      | Vai trò              | Công nghệ chính                                                 | Cổng mặc định |
| :----------- | :------------------- | :-------------------------------------------------------------- | :------------ |
| `ARAWMS_BE/` | REST API + WebSocket | Node.js, Express 4, MongoDB (Mongoose 8), JWT, Socket.IO        | `5000`        |
| `ARAWMS_FE/` | Giao diện web (SPA)  | React 18, Vite 5, Ant Design 6, React-Bootstrap, React Router 6 | `5173`        |

### Vai trò người dùng

Mỗi tài khoản có đúng một vai trò; sau khi đăng nhập, người dùng được đưa tới phân hệ của mình. Mở URL của phân hệ khác sẽ hiện trang 403. Hệ thống không cho đăng ký tài khoản công khai.

| Mã vai trò           | Tên                | Trang mặc định                           |
| :------------------- | :----------------- | :--------------------------------------- |
| `OWNER`              | Chủ cửa hàng       | `/owner/dashboard`                       |
| `WAREHOUSE_MANAGER`  | Quản lý kho        | `/warehouse/raw-materials/inbound`       |
| `WAREHOUSE_STAFF`    | Nhân viên kho      | `/warehouse/putaway`                     |
| `GARMENT_TECHNICIAN` | Kỹ thuật may / KCS | `/garment/material-inbound-verification` |
| `ACCOUNTANT`         | Kế toán            | `/accountant`                            |
| `SELLER`             | Bán hàng & CSKH    | `/seller/chat`                           |

Mọi vai trò đều xem và sửa hồ sơ, đổi mật khẩu tại `/account`.

---

# I. Installation Guides

## 1. System Requirements

### 1.1. Phần cứng (máy phát triển / máy chủ nhỏ)

| Thành phần  | Tối thiểu                                                              | Khuyến nghị                                    |
| :---------- | :--------------------------------------------------------------------- | :--------------------------------------------- |
| CPU         | 2 nhân                                                                 | 4 nhân                                         |
| RAM         | 4 GB                                                                   | 8 GB (khi chạy cùng lúc BE, FE, MongoDB local) |
| Ổ đĩa trống | 2 GB (gồm `node_modules` của 2 ứng dụng)                               | 5 GB nếu chạy MongoDB local                    |
| Mạng        | Cần Internet nếu dùng MongoDB Atlas, Cloudinary, GHN, Facebook, Google | –                                              |

### 1.2. Phần mềm bắt buộc

| Phần mềm    | Phiên bản                                                                  | Ghi chú                                                                                                |
| :---------- | :------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| Node.js     | **18.x trở lên** (khuyến nghị 20 LTS hoặc 22 LTS; dự án đã chạy trên 24.x) | Vite 5 và Jest 30 yêu cầu Node ≥ 18. Backend dùng ES Modules (`"type": "module"`).                     |
| npm         | Đi kèm Node.js (≥ 9)                                                       | Cả hai ứng dụng đều có `package-lock.json`, nên dùng `npm ci`.                                         |
| MongoDB     | MongoDB Atlas (cloud) **hoặc** MongoDB Community Server 6.0+ chạy local    | Backend kết nối qua biến `MONGODB_URI`.                                                                |
| Git         | Bất kỳ bản mới                                                             | Để clone mã nguồn.                                                                                     |
| Trình duyệt | Chrome / Edge bản mới                                                      | Chức năng quay video đóng gói cần **OPFS, IndexedDB và Web Locks**; quét mã vạch cần quyền **camera**. |

### 1.3. Dịch vụ bên ngoài (tùy chọn theo chức năng)

Hệ thống vẫn khởi động được khi thiếu các dịch vụ dưới đây; chỉ chức năng tương ứng bị tắt hoặc báo lỗi cấu hình.

| Dịch vụ                            | Dùng cho                                                                                                                                                   | Biến môi trường                                                                                       |
| :--------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| **Cloudinary**                     | Lưu ảnh sản phẩm và video đóng gói (chế độ `authenticated`). Thiếu cấu hình thì API upload trả `CLOUDINARY_NOT_CONFIGURED` và video nằm chờ trên máy quay. | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                                |
| **Giao Hàng Nhanh (GHN)**          | Tạo vận đơn, tra cứu trạng thái, nhận webhook giao hàng                                                                                                    | `GHN_BASE_URL`, `GHN_TOKEN`, `GHN_SHOP_ID`, `GHN_CLIENT_ID`, `GHN_WEBHOOK_SECRET`                     |
| **Facebook Graph / Messenger API** | Chat với khách hàng của Seller qua Fanpage                                                                                                                 | `FB_APP_ID`, `FB_APP_SECRET`, `FB_VERIFY_TOKEN`, `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `FB_PAGE_NAME` |
| **Google OAuth (Google Identity)** | Đăng nhập / liên kết tài khoản Google                                                                                                                      | `GOOGLE_CLIENT_ID` (loại _Web application_, chỉ Client ID)                                            |
| **SMTP** (Gmail, v.v.)             | Gửi email quên mật khẩu / đặt lại mật khẩu                                                                                                                 | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`                        |
| **ngrok** (hoặc domain công khai)  | Cho GHN và Facebook gọi webhook về máy local khi phát triển                                                                                                | –                                                                                                     |

### 1.4. Cấu hình mạng / cổng

| Cổng    | Dịch vụ                                                                  |
| :------ | :----------------------------------------------------------------------- |
| `5000`  | Backend API (`http://localhost:5000/api`) và Socket.IO (`/socket.io`)    |
| `5173`  | Frontend Vite dev server; tự proxy `/api` và `/socket.io` sang cổng 5000 |
| `27017` | MongoDB local (nếu không dùng Atlas)                                     |

Nếu dùng MongoDB Atlas, thêm IP của máy vào **Network Access** của cluster.

---

## 2. Installation Instruction

### 2.1. Clone mã nguồn

```bash
git clone https://github.com/HoangNhat44/ARAWMS.git
cd ARAWMS
```

### 2.2. Cài đặt và cấu hình Backend (`ARAWMS_BE`)

**Bước 1 – Cài thư viện**

```bash
cd ARAWMS_BE
npm ci
```

**Bước 2 – Tạo file `.env`**

Sao chép file mẫu rồi điền giá trị:

```bash
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

Nội dung tham khảo (chỉ 3 biến đầu là bắt buộc để chạy được):

```env
# ---- Bắt buộc ----
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/ARAWMS
# hoặc Atlas: mongodb+srv://<user>:<password>@<cluster>.mongodb.net/ARAWMS?retryWrites=true&w=majority

# ---- Nên có ----
JWT_SECRET=<chuỗi ngẫu nhiên ≥ 32 ký tự>   # bắt buộc khi NODE_ENV=production
JWT_EXPIRES_IN=7d
CLIENT_URL=http://localhost:5173           # origin được phép gọi API (CORS)
SETTINGS_ENCRYPTION_KEY=<chuỗi ≥ 32 ký tự> # mã hóa khóa API lưu trong DB; bỏ trống sẽ dùng JWT_SECRET

# ---- Google đăng nhập ----
GOOGLE_CLIENT_ID=<xxx>.apps.googleusercontent.com

# ---- Email đặt lại mật khẩu ----
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<email gửi>
SMTP_PASS=<app password>
SMTP_FROM="AraWMS <email gửi>"

# ---- Cloudinary ----
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# ---- GHN ----
GHN_BASE_URL=https://dev-online-gateway.ghn.vn/shiip/public-api
GHN_TOKEN=
GHN_SHOP_ID=
GHN_CLIENT_ID=
GHN_WEBHOOK_SECRET=
SHIPPING_SENDER_NAME=Kho Tổng ARAWMS
SHIPPING_SENDER_PHONE=
SHIPPING_SENDER_ADDRESS=

# ---- Facebook Messenger ----
FB_APP_ID=
FB_APP_SECRET=
FB_VERIFY_TOKEN=
FB_PAGE_ID=
FB_PAGE_ACCESS_TOKEN=
FB_PAGE_NAME=AraStore

# ---- Khác (tùy chọn) ----
MATERIAL_RECEIPT_ATTACHMENT_MAX_BYTES=5242880   # giới hạn file đính kèm phiếu nhập NVL (mặc định 5 MB)
```

> ⚠️ Không commit file `.env` (đã có trong `.gitignore`). `CLOUDINARY_API_SECRET`, `GHN_TOKEN`, `FB_APP_SECRET`, `SMTP_PASS` chỉ đặt ở backend, không bao giờ đưa vào frontend.
>
> Khi chưa đặt `JWT_SECRET` ở môi trường development, server tự sinh khóa ngẫu nhiên mỗi lần khởi động, nên mọi phiên đăng nhập sẽ mất sau khi restart.

**Bước 3 – Chuẩn bị database (chạy một lần)**

```bash
# Tạo index cần thiết cho danh mục sản phẩm
npm run migrate:catalog-offline-index
npm run check:catalog-offline-index

# Xóa index SKU cũ (chỉ cần với database đã có dữ liệu từ phiên bản trước)
npm run migrate:sku-index
```

**Bước 4 – Tạo tài khoản**

Hệ thống không có trang đăng ký công khai và không tự tạo tài khoản Owner.

- **Owner**: tạo bản ghi `User` có `roleCode: "OWNER"` trực tiếp trong MongoDB (ví dụ bằng MongoDB Compass), sau đó chạy script sau để cấp mật khẩu cho Owner chưa có mật khẩu:

  ```bash
  node scripts/prepareOwnerLogin.js           # chỉ kiểm tra, không ghi
  node scripts/prepareOwnerLogin.js --apply   # cấp mật khẩu cho Owner
  ```

- **Tài khoản kho mẫu** (`QLKHO` – Quản lý kho, `NVKHO` – Nhân viên kho). Script in mật khẩu ra **một lần duy nhất**, hãy lưu lại. Chạy lại không đổi mật khẩu đã có.

  ```bash
  node scripts/provision-warehouse-accounts.mjs
  ```

- **Nhân viên khác**: truyền thông tin qua biến môi trường. `STAFF_ROLE` là một trong `WAREHOUSE_MANAGER`, `WAREHOUSE_STAFF`, `GARMENT_TECHNICIAN`, `SELLER`, `ACCOUNTANT`; mật khẩu dài 8 ký tự đến 72 byte.

  ```bash
  # Bash
  STAFF_EMAIL=seller01@arawms.local STAFF_NAME="Nhân viên bán hàng" \
  STAFF_EMPLOYEE_CODE=NVBH01 STAFF_PASSWORD='MatKhau@123' STAFF_ROLE=SELLER \
  npm run provision:employee
  ```

  ```powershell
  # PowerShell
  $env:STAFF_EMAIL="seller01@arawms.local"; $env:STAFF_NAME="Nhân viên bán hàng"
  $env:STAFF_EMPLOYEE_CODE="NVBH01"; $env:STAFF_PASSWORD="MatKhau@123"; $env:STAFF_ROLE="SELLER"
  npm run provision:employee
  ```

  Sau khi đăng nhập, Owner có thể quản lý thêm nhân viên trên giao diện.

**Bước 5 – (Tùy chọn) Nạp dữ liệu demo**

```bash
npm run seed:demo
```

Script nạp dữ liệu mẫu (nguyên vật liệu, nhà cung cấp, hợp đồng, phiếu nhập, đơn hàng, kiểm kê… có tiền tố `DEMO-`) cho 5 năm gần nhất. Chạy lại không ghi đè dữ liệu và không tạo tài khoản.

**Bước 6 – Khởi chạy backend**

```bash
npm run dev     # môi trường phát triển (nodemon, tự reload)
npm start       # môi trường production
```

Kiểm tra: mở `http://localhost:5000/api/health`, kết quả mong đợi `{"status":"ok", ...}`. Terminal in `MongoDB Atlas Connected: <host>` khi kết nối DB thành công.

### 2.3. Cài đặt và cấu hình Frontend (`ARAWMS_FE`)

Mở **terminal thứ hai**:

```bash
cd ARAWMS_FE
npm ci
npm run dev
```

Vite mở `http://localhost:5173` và tự chuyển `/api`, `/socket.io` sang backend cổng 5000, nên khi phát triển **không cần** file `.env` cho frontend.

Biến môi trường tùy chọn (đặt trong `ARAWMS_FE/.env.local`, có tiền tố `VITE_`):

| Biến                              | Mặc định                      | Ý nghĩa                                                                          |
| :-------------------------------- | :---------------------------- | :------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL`               | `/api`                        | URL API khi frontend và backend khác domain, ví dụ `https://api.example.com/api` |
| `VITE_SOCKET_URL`                 | suy ra từ `VITE_API_BASE_URL` | URL máy chủ Socket.IO                                                            |
| `VITE_PACKING_UPLOAD_CONCURRENCY` | `2`                           | Số video đóng gói upload đồng thời                                               |

### 2.4. Đăng nhập lần đầu

1. Đảm bảo backend (cổng 5000) và frontend (cổng 5173) đều đang chạy.
2. Truy cập `http://localhost:5173`.
3. Đăng nhập bằng **email hoặc mã nhân viên** cùng mật khẩu đã tạo ở Bước 4.
4. Hệ thống chuyển tới trang mặc định theo vai trò (xem bảng _Vai trò người dùng_ ở trên).

### 2.5. Cấu hình tích hợp bên ngoài (khi cần)

- **Webhook GHN**: dùng ngrok (`ngrok http 5000`) để có URL công khai, sau đó đăng ký với GHN qua
  `POST /api/carriers/ghn/webhook/register` với body `{ "url": "https://<ngrok-domain>/api/ghn/webhook" }`.
- **Webhook Facebook Messenger**: trong Meta for Developers, đặt Callback URL là
  `https://<ngrok-domain>/api/conversations/routing/inbound-webhook` và Verify Token trùng với `FB_VERIFY_TOKEN`.
- **Google OAuth**: trong Google Cloud Console, thêm `http://localhost:5173` vào _Authorized JavaScript origins_ của OAuth Client ID.
- **Cloudinary**: tạo thư mục lưu trữ chuẩn bằng `node scripts/ensure-arastore-cloudinary-folders.mjs`.

### 2.6. Build production

```bash
# Frontend: tạo bản build tĩnh trong ARAWMS_FE/dist/
cd ARAWMS_FE
npm run build
npm run preview          # xem thử bản build

# Backend
cd ../ARAWMS_BE
# đặt NODE_ENV=production và JWT_SECRET ≥ 32 ký tự trong .env
npm start
```

Khi triển khai, phục vụ thư mục `dist/` bằng web server (Nginx, v.v.) và chuyển tiếp `/api`, `/socket.io` (bật WebSocket) sang backend; đặt `CLIENT_URL` của backend bằng domain frontend.

### 2.7. Chạy kiểm thử

```bash
# Backend (Jest + mongodb-memory-server, không cần DB thật)
cd ARAWMS_BE
npm test
npm run test:coverage

# Frontend (Node test runner)
cd ARAWMS_FE
npm test
```

Lần chạy đầu, `mongodb-memory-server` tải bản MongoDB nhị phân nên cần Internet.

### 2.8. Lỗi thường gặp

| Triệu chứng                                                       | Nguyên nhân / Cách xử lý                                                                                                           |
| :---------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| `[Database Error] Connection Failed`                              | Sai `MONGODB_URI`, MongoDB local chưa chạy, hoặc IP chưa được thêm vào Network Access của Atlas.                                   |
| `EADDRINUSE: 5000` / `5173`                                       | Cổng đang bị dùng. Dừng phiên chạy cũ hoặc đổi `PORT` (khi đổi cổng backend, sửa `target` proxy trong `ARAWMS_FE/vite.config.js`). |
| Đăng nhập xong bị đăng xuất sau khi restart backend               | Chưa đặt `JWT_SECRET` cố định trong `.env`.                                                                                        |
| Lỗi CORS khi gọi API                                              | `CLIENT_URL` không khớp origin của frontend.                                                                                       |
| `CLOUDINARY_NOT_CONFIGURED` khi upload                            | Thiếu 3 biến Cloudinary ở backend.                                                                                                 |
| `Cần SETTINGS_ENCRYPTION_KEY hoặc JWT_SECRET...` khi lưu khóa API | Đặt `SETTINGS_ENCRYPTION_KEY` hoặc `JWT_SECRET` dài ít nhất 32 ký tự.                                                              |
| Không quét được mã vạch                                           | Trình duyệt chưa được cấp quyền camera; camera chỉ hoạt động trên `localhost` hoặc HTTPS.                                          |

---

## Cấu trúc thư mục

```text
ARAWMS/
├── ARAWMS_BE/                 # Backend Express
│   ├── server.js              # Điểm khởi động: kết nối DB, Socket.IO, mở cổng
│   ├── scripts/               # Script migrate, seed, tạo tài khoản
│   ├── tests/                 # Kiểm thử Jest
│   └── src/
│       ├── app.js             # Cấu hình Express, CORS, route /api
│       ├── config/            # db.js, env.js, socket.js, Cloudinary
│       ├── models/            # Mongoose schema
│       ├── modules/           # Nghiệp vụ theo phân hệ (routes/controller/service)
│       ├── routes/            # Gắn các module vào /api
│       └── common/            # middleware, hằng số, tiện ích dùng chung
├── ARAWMS_FE/                 # Frontend React + Vite
│   ├── vite.config.js         # Cổng 5173 và proxy sang backend
│   └── src/
│       ├── pages/             # Owner, warehouse, garment, seller, accountant, account
│       ├── routes/            # AppRouter, phân quyền theo vai trò
│       ├── services/          # Gọi API bằng Axios
│       ├── components/ hooks/ context/ theme/ styles/ utils/
└── ARAWMS_DOCS/               # ERD, use case, báo cáo kiểm thử
```
