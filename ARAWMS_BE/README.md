# 👕 AraWMS – AraStore Fashion Warehouse Management System (Backend Service)

> **Hệ thống Quản lý Kho Thời trang Tập trung & Vận hành Sản xuất Chuyên biệt cho AraStore**

---

##  Mục lục
1. [Giới thiệu Dự án]
2. [Công nghệ Sử dụng (Tech Stack)]
3. [Kiến trúc Code (Code Architecture)]
4. [Cấu trúc Thư mục Dự án]
5. [Phân công Nhiệm vụ (Team Members & Responsibilities)]
6. [Phạm vi & Các Module Nghiệp vụ Chính]
7. [Hệ thống Phân quyền (RBAC)]
8. [Tích hợp Bên thứ ba (3rd Party Integrations)]
9. [Hướng dẫn Cài đặt & Khởi chạy]

---

##  Giới thiệu Dự án

**AraWMS (AraStore Warehouse Management System)** là giải pháp phần mềm quản lý kho và vận hành sản xuất thời trang chuyên biệt. Hệ thống được thiết kế nhằm số hóa và tập trung hóa toàn bộ chuỗi cung ứng:
* **Quản lý Vật tư & Vải cuộn độc bản**: Mã hóa Barcode từng cuộn vải, quản lý vị trí kho theo định dạng Zone / Rack / Bin và tận dụng tối đa vải vụn/cuộn dở.
* **Kỹ thuật May, BOM & MRP**: Quản lý định mức kỹ thuật (BOM), tính toán nhu cầu nguyên vật liệu (MRP) và kiểm soát tỷ lệ hao hụt vải (vượt 3% phải duyệt cấp chủ shop).
* **Social Commerce LiveChat**: Tích hợp Facebook Messenger LiveChat giúp kiểm tra tồn kho real-time theo SKU và chốt đơn tự động giữ kho.
* **Fulfillment & Quản lý Đổi trả**: Hỗ trợ Pick-list, in vận đơn, bàn giao vận chuyển (GHN) và kiểm tra phân loại hàng đổi trả (sạc 0% nếu bẩn/mất tag).
* **Kế toán Quản trị & P&L Real-time**: Tự động tính giá vốn hàng bán (COGS), đối soát chênh lệch COD và xuất báo cáo Lợi nhuận P&L thời gian thực.

---

##  Công nghệ Sử dụng (Tech Stack)

### Backend Service (Chính)
| Thành phần | Công nghệ | Mô tả / Mục đích sử dụng |
| :--- | :--- | :--- |
| **Runtime Environment** | Node.js (v18+) | Môi trường thực thi JavaScript server-side |
| **Web Framework** | Express.js | Framework chính để xây dựng RESTful APIs (sử dụng ES Modules `import/export`) |
| **Database** | MongoDB Atlas | Cơ sở dữ liệu NoSQL đám mây linh hoạt |
| **ODM Framework** | Mongoose ODM | Quản lý schema, mối quan hệ dữ liệu & query MongoDB |
| **Authentication** | JSON Web Token (JWT) & BcryptJS | Xác thực người dùng và mã hóa mật khẩu an toàn |
| **Security & Middleware** | CORS, Express-JSON, Express-Urlencoded | Kiểm soát truy cập cross-origin và parse request payload |
| **Logging & Tools** | Morgan, Dotenv, Nodemon | Ghi log HTTP Request môi trường Dev, quản lý biến môi trường và Hot-reload |

### Ecosystem & Client Layer
| Layer | Technology | Usage |
| :--- | :--- | :--- |
| **Frontend** | React.js (Single Page Application) | Giao diện người dùng Web App |
| **Build Tool & Routing** | Vite 5 / React Router 6 | Dev server, build production và điều hướng theo vai trò |
| **State Management** | React Context | Quản lý phiên đăng nhập và trạng thái dùng chung |
| **UI Library** | Ant Design / React-Bootstrap | Thiết kế giao diện hiện đại, responsive |
| **HTTP Client** | Axios | Gửi request tương tác REST API backend |
| **Social API** | Facebook Graph API & Messenger API | Tích hợp tin nhắn, LiveChat và CSKH |
| **Logistics API** | Giao Hàng Nhanh (GHN) API | Kết nối tạo đơn hàng và đẩy thông tin vận chuyển |

---

## Kiến trúc Code (Code Architecture)

Backend tổ chức theo **module nghiệp vụ** (feature-based). Mỗi chức năng nằm trong một thư mục con của `src/modules/` và tự chứa các tầng `*.routes.js → *.controller.js → *.service.js` (kèm `*.validation.js` khi cần). Models Mongoose và các thành phần dùng chung được tách riêng để mọi module cùng sử dụng.

```mermaid
graph TD
    Client[React.js Frontend / External Apps] -->|HTTP REST /api| Router[src/routes - gắn module vào /api]
    Router -->|Check Auth & Roles| Middleware[src/common/middlewares]
    Middleware -->|Pass Request| Controller[src/modules/*/*.controller.js]
    Controller -->|Validate & Call Business Logic| Service[src/modules/*/*.service.js]
    Service -->|Shared helpers| Common[src/common/services, utils]
    Service -->|Database Queries| Model[src/models - Mongoose]
    Model -->|Read/Write Data| MongoDB[(MongoDB Atlas)]
    Service -->|External Integration| External[Facebook Graph API / GHN API / Cloudinary / SMTP]
    Service -->|Realtime events| Socket[Socket.IO - src/config/socket.js]
    Controller -->|Format Standard JSON Response| Client
```

### Chi tiết Phân lớp Architecture:
1. **Routes (`src/routes/`)**: `index.js` và `api.js` gắn route của từng module vào tiền tố `/api` (ví dụ `/api/auth`, `/api/stocktake`, `/api/carriers/ghn`) và cung cấp `/api/health`.
2. **Middlewares dùng chung (`src/common/middlewares/`)**:
   - `authenticate.js`: Xác thực JWT và phiên đăng nhập.
   - `authorizeRole.js`, `authorizePermission.js`: Phân quyền theo vai trò (RBAC) và theo quyền chi tiết.
   - `errorHandler.js`: Bắt lỗi tập trung, trả lỗi chuẩn hóa (404, 500).
   - `chatUpload.js`: Nhận file đính kèm chat của Seller.
3. **Module nghiệp vụ (`src/modules/<nhóm>/<chức năng>/`)**: Mỗi chức năng gồm:
   - `*.routes.js`: Khai báo endpoint và middleware.
   - `*.validation.js`: Kiểm tra dữ liệu đầu vào.
   - `*.controller.js`: Đọc params/query/body, gọi service, trả JSON.
   - `*.service.js`: Business logic (giữ kho, kiểm kê, đối soát COD, tạo vận đơn GHN,...).
4. **Services & Utils dùng chung (`src/common/services/`, `src/common/utils/`, `src/common/constants/`)**: Sinh mã vạch, lưu media lên Cloudinary, gửi thông báo realtime, quyền truy cập kho, chuẩn hóa response, enum vai trò và trạng thái.
5. **Models (`src/models/`)**: Mongoose schema (User, Role, Product, Sku, RawMaterial, FabricRoll, SalesOrder, StocktakeSession,...); `index.js` nạp toàn bộ model khi khởi động.
6. **Config (`src/config/`)**: `db.js` (kết nối MongoDB), `env.js` (đọc biến môi trường), `socket.js` (Socket.IO), `cloudinaryFolders.js`.

---

## Cấu trúc Thư mục Dự án

```text
ARAWMS_BE/
├── .env                  # Biến môi trường (PORT, MONGO_URI, JWT_SECRET,...)
├── .gitignore            # Khai báo file bỏ qua khi commit Git
├── package.json          # Quản lý dependencies và npm scripts
├── server.js             # Entry point: kết nối MongoDB, khởi tạo Socket.IO, mở cổng
├── README.md             # Tài liệu backend
├── scripts/              # Script migrate index, seed dữ liệu demo, tạo tài khoản
├── uploads/              # File đính kèm chat (phục vụ tĩnh qua /uploads)
└── src/
    ├── app.js            # Khởi tạo Express: JSON parser, CORS, Morgan, /api, xử lý lỗi
    ├── config/           # db.js, env.js, socket.js, cloudinaryFolders.js
    ├── routes/           # index.js, api.js – gắn các module vào /api
    ├── models/           # Mongoose models & schemas
    ├── common/
    │   ├── constants/    # Enum vai trò, trạng thái, đơn vị vật tư
    │   ├── middlewares/  # authenticate, authorizeRole, authorizePermission, errorHandler...
    │   ├── services/     # Dịch vụ dùng chung (barcode, media, realtime, quyền kho...)
    │   └── utils/        # apiResponse, httpError, productCode...
    └── modules/          # Nghiệp vụ theo phân hệ
        ├── system-administration/          # Đăng nhập, Google, quên mật khẩu, cài đặt hệ thống
        ├── user-management/                # Nhân viên, phân quyền, nhật ký hoạt động
        ├── master-data/                    # Danh mục vật tư, sản phẩm, cấu trúc kho
        ├── warehouse-management/           # Sản phẩm, sơ đồ kho, cất hàng, báo cáo kho
        ├── raw-material-warehousing/       # Nhập / xuất kho nguyên phụ liệu
        ├── raw-material-inventory/         # Định giá tồn kho nguyên phụ liệu
        ├── finished-goods-warehousing/     # Cất hàng thành phẩm, cách ly hàng lỗi, định giá
        ├── garment-technical/              # Kỹ thuật may / KCS
        ├── inventory-auditing/             # Kiểm kê
        ├── order-fulfillment/              # QR đơn hàng, đóng gói có video
        ├── shipping/, ghn/                 # Vận chuyển, tích hợp & webhook GHN
        ├── reverse-logistics/              # Hoàn trả
        ├── conversational-commerce/        # Chat Facebook Messenger, CRM, tra tồn kho
        ├── supplier-contracts/             # Hợp đồng nhà cung cấp
        ├── financial-intelligence/         # Đối soát COD, công nợ, định giá tồn kho, dashboard kế toán
        ├── managerial-financial-analytics/ # Báo cáo quản trị cho Owner
        └── notifications/                  # Thông báo
```

---

## Phân công Nhiệm vụ (Team Members & Responsibilities)

| Thành viên | Vai trò (Role) | Trách nhiệm chính (Main Responsibilities) |
| :--- | :--- | :--- |
| **Hoàng Huy Nhật** | Project Leader / Fullstack Developer | Manage project planning and task allocation, monitor progress, develop backend APIs and frontend features, review source code, coordinate team communication. |
| **Đinh Trần Duy Anh** | Frontend Developer / Business Analyst | Analyze business requirements, design user interfaces, develop frontend features, coordinate with the backend team, and support requirement validation and testing. |
| **Nguyễn Ngọc Huy HE171157** | Fullstack Developer | Develop frontend and backend modules, integrate APIs, support deployment and debugging. |
| **Nguyễn Ngọc Huy HE173359** | Backend Developer | Develop backend services, business logic, database operations, API integration, and system optimization. |
| **Nguyễn Quang Huy** | Backend Developer, Tester | Develop backend modules, database integration, authentication and payment services, support testing and maintenance. |

---

## Phạm vi & Các Module Nghiệp vụ Chính

| Nhóm Module | Tính năng & Trách nhiệm chính |
| :--- | :--- |
| **User & Authorization** | Quản lý tài khoản, phân quyền vai trò (RBAC), nhật ký thao tác hệ thống (Audit logs). |
| **Product & SKU** | Quản lý danh mục sản phẩm, biến thể (Color, Size), mã Barcode sản phẩm thời trang. |
| **Raw Material & Roll** | Quản lý kho vải cuộn độc bản, mã hóa Barcode cuộn vải, vị trí Zone/Rack/Bin, quản lý vải vụn/cuộn dở. |
| **Technical Spec & BOM** | Quản lý thông số kỹ thuật garment spec, sơ đồ giác sơ đồ (Pattern Layout), quản lý phiên bản BOM (v1.0, v1.1). |
| **Production & MRP** | Lệnh sản xuất (Production Order), tính toán nguyên vật liệu (MRP), giữ vải kho và kiểm soát hao hụt vải. |
| **Social Commerce** | Tích hợp Facebook Messenger LiveChat, tra cứu tồn kho real-time theo SKU, chốt đơn trực tiếp. |
| **Sales Order & Fulfillment** | Đơn bán hàng, tự động giữ kho tạm thời, quy trình Pick-list, in nhãn vận chuyển và bàn giao GHN. |
| **Returns & Inspection** | Tiếp nhận yêu cầu đổi/trả hàng, kiểm định tình trạng sản phẩm (sạc 0% với hàng bẩn/mất tag). |
| **Finance & Accounting** | Đối soát COD đơn vận chuyển, xử lý chênh lệch COD, quản lý công nợ NCC và tự động tính COGS. |
| **BI & Analytics** | Dashboard báo cáo quản trị real-time, phân tích định giá tồn kho và báo cáo Lợi nhuận P&L. |

---

## Hệ thống Phân quyền (RBAC)

| Vai trò (Role) | Quyền hạn chính |
| :--- | :--- |
| **Shop Owner** | Xem BI Dashboard, Báo cáo P&L, định giá tồn kho, phê duyệt các ngoại lệ rủi ro cao (hao hụt vải > 3%, điều chỉnh kho lớn). |
| **General Manager** | Cấu hình tham số hệ thống, duyệt BOM, tạo và phát hành Lệnh sản xuất, quản lý NCC và đơn vị vận chuyển. |
| **BOM Manager** | Quản lý hồ sơ Pattern Layout, thiết kế và chốt phiên bản BOM, kiểm soát định mức hao hụt nguyên liệu. |
| **Warehouse Manager** | Cấu hình sơ đồ kho Zone/Rack/Bin, duyệt phiếu nhập/xóa kho, thực hiện kiểm kê và xử lý hàng lỗi. |
| **Warehouse Staff** | In và dán mã Barcode, xếp kho, thực hiện picking theo Pick-list, đóng gói, quét mã bàn giao vận chuyển và kiểm tra hàng trả. |
| **Accountant** | Đối soát tiền COD, xử lý đơn lệch tiền COD, quản lý công nợ nhà cung cấp, duyệt tài chính đổi trả và tính COGS. |
| **Saler** | Tương tác khách hàng trên Facebook LiveChat, tra cứu tồn kho real-time, tạo đơn hàng giữ kho và tạo yêu cầu đổi trả. |
| **Automated System** | Đồng bộ tin nhắn Messenger, sinh mã Barcode tự động, chạy thuật toán MRP, tự động giữ/giải phóng kho và gửi cảnh báo. |

---

## Tích hợp Bên thứ ba (3rd Party Integrations)

* **Facebook Graph API & Messenger API**: Xử lý tin nhắn CSKH và chốt đơn thời gian thực.
* **Giao Hàng Nhanh (GHN) API**: Tạo vận đơn tự động, tra cứu mã vận đơn và cập nhật trạng thái giao nhận.

> *Lưu ý*: Phiên bản v1.0 tập trung hoàn thiện kênh Facebook Messenger, không bao gồm tích hợp tự động với Shopee / TikTok Shop và không thay thế phần mềm kế toán thuế chuyên dụng.

---

## Hướng dẫn Cài đặt & Khởi chạy

### Tạo tài khoản kho

Chạy `node scripts/provision-warehouse-accounts.mjs` trong thư mục `ARAWMS_BE` để tạo tài khoản `QLKHO` và `NVKHO` trong MongoDB Atlas khi chưa có. Script in mật khẩu của tài khoản mới một lần để lưu an toàn. Chạy lại script không đổi mật khẩu của tài khoản đã tồn tại.

### 1. Yêu cầu Tiền đề (Prerequisites)
* Node.js (phiên bản v18.x trở lên)
* npm hoặc yarn
* Tài khoản MongoDB Atlas (hoặc MongoDB Community Server local)

### 2. Các bước Cài đặt

1. **Clone repository về máy local:**
   ```bash
   git clone https://github.com/HoangNhat44/ARAWMS.git
   cd ARAWMS/ARAWMS_BE
   ```

2. **Cài đặt các gói phụ thuộc (Dependencies):**
   ```bash
   npm install
   ```

3. **Cấu hình biến môi trường (`.env`):**
   Tạo file `.env` tại thư mục gốc với các thông tin mẫu sau:
   ```env
   PORT=5000
   NODE_ENV=development
   MONGODB_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/arawms?retryWrites=true&w=majority
   JWT_SECRET=<chuỗi ngẫu nhiên ít nhất 32 ký tự>
   CLIENT_URL=http://localhost:5173
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_api_key
   CLOUDINARY_API_SECRET=your_api_secret
   ```

   Video đóng hàng được upload lên Cloudinary dưới dạng `authenticated`. Chỉ đặt API secret ở backend,
   không đưa vào frontend hoặc commit lên Git. Nếu chưa cấu hình ba biến Cloudinary, video sẽ nằm
   trong hàng chờ tạm trên thiết bị quay và API upload báo `CLOUDINARY_NOT_CONFIGURED`.
   Trình duyệt cần OPFS, IndexedDB và Web Locks để lưu video an toàn và tránh hai tab upload trùng.
   File video tạm nằm trong OPFS; metadata queue nằm trong IndexedDB. Mặc định có tối đa 2 upload
   đồng thời (`VITE_PACKING_UPLOAD_CONCURRENCY` ở frontend nếu cần đổi). Video đã lên Cloudinary
   nhưng MongoDB chưa xác nhận sẽ ở trạng thái `SYNC_PENDING` để thử đồng bộ lại theo `recordingId`.
   Backend nhận video qua chunked upload (giới hạn ứng dụng 512 MB; giới hạn tài khoản Cloudinary
   có thể thấp hơn). Upload chỉ chạy khi trang web còn mở và người dùng đã đăng nhập.

4. **Khởi chạy Server Backend:**
   - **Môi trường Phát triển (Development):**
     ```bash
     npm run dev
     ```
   - **Môi trường Thực thi Sản xuất (Production):**
     ```bash
     npm start
     ```


