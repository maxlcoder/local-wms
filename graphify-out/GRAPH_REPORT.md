# Graph Report - local-wms  (2026-12-24)

## Corpus Check
- 58 files · ~21,964 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 3 file(s) not represented in the graph (top: (none) 2, .conf 1)

## Summary
- 554 nodes · 1149 edges · 18 communities (15 shown, 3 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 118 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `bef4bcbc`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- MobileApp.jsx
- InventoryStore
- spaces.go
- State
- 衣仓系统启动指南
- healthcheck
- main.go
- admin/package.json
- h5/package.json
- pc/package.json
- shared/package.json
- base
- scripts
- 项目协作规则
- local-wms/api
- nginx
- captcha.go

## God Nodes (most connected - your core abstractions)
1. `InventoryStore` - 38 edges
2. `api()` - 25 edges
3. `MobileApp()` - 22 edges
4. `App()` - 21 edges
5. `main()` - 18 edges
6. `State` - 17 edges
7. `Home` - 16 edges
8. `writeSync()` - 16 edges
9. `MemberManagement` - 14 edges
10. `registerPlatformRoutes()` - 14 edges

## Surprising Connections (you probably didn't know these)
- `State` --references--> `Category`  [EXTRACTED]
  services/api/cmd/api/inventory.go → services/api/cmd/api/catalog.go
- `main()` --calls--> `makeCaptcha()`  [INFERRED]
  services/api/cmd/api/main.go → services/api/cmd/api/captcha.go
- `validatePlatformRole()` --calls--> `spaceError()`  [INFERRED]
  services/api/cmd/api/platform_rbac.go → services/api/cmd/api/spaces.go
- `writeResource()` --calls--> `apply()`  [INFERRED]
  services/api/cmd/api/resources.go → services/api/cmd/api/inventory.go
- `TestMemberInventoryProjection()` --calls--> `visibleState()`  [INFERRED]
  services/api/cmd/api/spaces_test.go → services/api/cmd/api/spaces.go

## Import Cycles
- None detected.

## Communities (18 total, 3 thin omitted)

### Community 0 - "MobileApp.jsx"
Cohesion: 0.05
Nodes (67): AccessManager(), auditLabels, labels, initialData, Login(), submit(), platform(), PlatformApp() (+59 more)

### Community 1 - "InventoryStore"
Cohesion: 0.07
Nodes (49): AccountPanel, .body, .title, AccountSheet, .id, inbox, password, profile (+41 more)

### Community 2 - "spaces.go"
Cohesion: 0.11
Nodes (32): Product, spaceGrant, spaceQuery, registerProfileRoutes(), token(), loginLock(), main(), getPlatformAuthorization() (+24 more)

### Community 3 - "State"
Cohesion: 0.13
Nodes (17): CatalogEdit, Command, Event, SKU, State, Warehouse, TestCatalogRemovesSKUWithHistory(), TestCatalogWithoutWarehouse() (+9 more)

### Community 4 - "衣仓系统启动指南"
Cohesion: 0.04
Nodes (43): 启动与构建, 衣仓, 首版边界, 1. 使用范围, 2.1 空间成员与仓库角色, 2.2 平台管理端, 2. 账户与仓库, 3.1 品类与单位 (+35 more)

### Community 5 - "healthcheck"
Cohesion: 0.06
Nodes (31): build, depends_on, environment, ports, GO_IMAGE, args, context, postgres (+23 more)

### Community 6 - "main.go"
Cohesion: 0.09
Nodes (8): Category, platformAuthorization, platformRole, validImage(), newPlatformAuthorization(), TestPlatformAuthorization(), equalPermissionSets(), validatePlatformRole()

### Community 7 - "admin/package.json"
Cohesion: 0.11
Nodes (22): dependencies, antd@^5.22.0, @local-wms/shared@0.1.0, react@^18.3.1, react-dom@^18.3.1, devDependencies, vite@^5.4.0, @vitejs/plugin-react@^4.3.0 (+14 more)

### Community 8 - "h5/package.json"
Cohesion: 0.11
Nodes (22): dependencies, antd-mobile@^5.39.0, @local-wms/shared@0.1.0, react@^18.3.1, react-dom@^18.3.1, devDependencies, vite@^5.4.0, @vitejs/plugin-react@^4.3.0 (+14 more)

### Community 9 - "pc/package.json"
Cohesion: 0.11
Nodes (22): dependencies, antd@^5.22.0, @local-wms/shared@0.1.0, react@^18.3.1, react-dom@^18.3.1, devDependencies, vite@^5.4.0, @vitejs/plugin-react@^4.3.0 (+14 more)

### Community 10 - "shared/package.json"
Cohesion: 0.10
Nodes (22): optional, exports, ./api, ./captcha, ./catalog, ./damaged-stock, ./desktop, ./library (+14 more)

### Community 11 - "base"
Cohesion: 0.11
Nodes (17): GENERATE_INFOPLIST_FILE, INFOPLIST_KEY_CFBundleDisplayName, INFOPLIST_KEY_LSApplicationCategoryType, INFOPLIST_KEY_NSAppTransportSecurity_NSAllowsLocalNetworking, INFOPLIST_KEY_NSLocalNetworkUsageDescription, PRODUCT_BUNDLE_IDENTIFIER, iOS, platform (+9 more)

### Community 12 - "scripts"
Cohesion: 0.22
Nodes (8): name, private, scripts, admin, build, h5, pc, workspaces

### Community 13 - "项目协作规则"
Cohesion: 0.40
Nodes (4): graphify, RESTful 接口规范, 设计文档同步, 项目协作规则

### Community 16 - "nginx"
Cohesion: 0.12
Nodes (15): image, ports, restart, depends_on, image, ports, restart, volumes (+7 more)

## Knowledge Gaps
- **15 isolated node(s):** `.title`, `.id`, `inbox`, `password`, `profile` (+10 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 187 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `antd-mobile` connect `h5/package.json` to `MobileApp.jsx`?**
  _High betweenness centrality (0.014) - this node is a cross-community bridge._
- **What connects `.title`, `.id`, `inbox` to the rest of the system?**
  _15 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `MobileApp.jsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05280875236692615 - nodes in this community are weakly interconnected._
- **Why does `main()` connect `spaces.go` to `State`, `main.go`, `captcha.go`?**
  _High betweenness centrality (0.011) - this node is a cross-community bridge._
- **Should `InventoryStore` be split into smaller, more focused modules?**
  _Cohesion score 0.06736741519350214 - nodes in this community are weakly interconnected._
- **Should `spaces.go` be split into smaller, more focused modules?**
  _Cohesion score 0.11463046757164404 - nodes in this community are weakly interconnected._
- **Should `State` be split into smaller, more focused modules?**
  _Cohesion score 0.12834224598930483 - nodes in this community are weakly interconnected._