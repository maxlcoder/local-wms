# 衣仓

仓库库存管理首版。Web 和 iOS 使用同一个 API，支持注册登录、创建和切换仓库、复用商品 SKU、入库、销售、退货、盘点及库存流水。

| 目录 | 用途 |
|---|---|
| `services/api` | Gin API。PostgreSQL 保存账户和库存，Redis 保存 24 小时登录会话 |
| `apps/h5` | 移动 H5，Vite、React、Ant Design Mobile |
| `apps/pc` | PC 库存工作台，Vite、React、Ant Design |
| `apps/admin` | 独立平台管理端，Vite、React、Ant Design |
| `apps/shared` | Web 共用的 API 调用、空间成员组件与 PC 工作台界面 |
| `apps/ios` | SwiftUI iOS 客户端和 XcodeGen 项目配置 |
| `h5` | 早期浏览器本地原型。其数据与共享 API 独立 |

## 启动与构建

见[系统启动指南](系统启动指南.md)，涵盖后端、三个 Web 端、iOS、验收和常见故障。

## 首版边界

- PC 工作台集中提供仓库概览、成员授权与空间审计。H5 和 iOS 也支持成员管理。平台管理端使用独立账号，可查询空间概况、停用或恢复用户并查看平台审计。
- SKU 使用品类与可选规格文字。支持录入条码和按条码搜索。结构化规格字典、相机扫码、销售整单多明细、跨仓调拨和单件追溯留待后续。
- PostgreSQL 首版使用每账户一条 JSONB 库存快照。库存操作在行锁事务中保存并通过命令 ID 去重。后续可迁移为开发设计中的关系表以支持大库存和细粒度并发。
- Compose 中的数据库配置用于本机开发。上线需配置 HTTPS、生产凭据、登录限流和持久化备份。
