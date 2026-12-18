# 衣仓

仓库库存管理首版。Web 和 iOS 使用同一个 API，支持注册登录、创建和切换仓库、复用商品 SKU、入库、销售、退货、盘点及库存流水。

| 目录 | 用途 |
|---|---|
| `services/api` | Gin API。PostgreSQL 保存账户和库存，Redis 保存 24 小时登录会话 |
| `apps/h5` | 移动 H5，Vite、React、Ant Design Mobile |
| `apps/pc` | PC 库存工作台，Vite、React、Ant Design |
| `apps/admin` | 仓库所有者管理后台，Vite、React、Ant Design |
| `apps/shared` | Web 共用的 API 调用，以及 PC 与管理后台共用的 Ant Design 界面 |
| `apps/ios` | SwiftUI iOS 客户端和 XcodeGen 项目配置 |
| `h5` | 早期浏览器本地原型。其数据与共享 API 独立 |

## 本地启动

使用 Docker Compose 启动 PostgreSQL、Redis 和 API。Web 使用 Node.js 18 或以上版本。

```sh
docker compose up --build -d
npm install
```

根目录使用 npm workspaces 统一安装。各 Web 应用通过自己的 `package.json` 声明依赖和构建命令，`apps/shared` 提供共用模块。

在不同终端运行所需 Web 入口。

| 命令 | 页面 |
|---|---|
| `npm run h5` | http://localhost:5173 |
| `npm run pc` | http://localhost:5174 |
| `npm run admin` | http://localhost:5175 |
| `npm run build` | 构建各应用的 `dist` 目录 |

也可以单独操作指定工作区，例如 `npm run build --workspace @local-wms/h5` 或 `npm run dev --workspace @local-wms/admin`。

三端可使用同一账户登录。Vite 将 `/api` 转发到本机的 8080 端口。静态部署时由反向代理将同源的 `/api` 转发至 Gin。

## iOS

在安装 Xcode、iOS 16 或更高版本模拟器和 XcodeGen 的 Mac 上运行：

```sh
cd apps/ios
xcodegen generate
open LocalWMS.xcodeproj
```

在模拟器运行 `LocalWMS`。模拟器默认使用 `http://localhost:8080`。真机请使用真机可访问的 HTTPS 服务地址。

## 首版边界

- 管理后台面向当前仓库所有者，可查看账户内仓库概览并处理库存。平台运营权限、仓库成员邀请和角色分工留待后续。
- SKU 使用品类与可选规格文字。支持录入条码和按条码搜索。结构化规格字典、相机扫码、销售整单多明细、跨仓调拨和单件追溯留待后续。
- PostgreSQL 首版使用每账户一条 JSONB 库存快照。库存操作在行锁事务中保存并通过命令 ID 去重。后续可迁移为开发设计中的关系表以支持大库存和细粒度并发。
- Compose 中的数据库配置用于本机开发。上线需配置 HTTPS、生产凭据、登录限流和持久化备份。
