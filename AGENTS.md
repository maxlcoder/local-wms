# 项目协作规则

## 设计文档同步

本规则适用于整个仓库。每次用户确认设计调整或代码改变产品行为、数据结构、接口、技术架构时，在同一任务内主动同步设计文档，无需用户另行提醒。

- 检查根目录的《产品功能设计.md》和《产品开发设计.md》。将业务范围、端侧能力、操作流程、限制和验收条件写入功能设计，将对应的架构、数据模型、接口、兼容性、校验、事务和验证要求写入开发设计。根据实际影响修改相关章节。
- 两份文档只描述当前有效设计。直接改写对应章节，合并重复内容，移除失效规则和冲突示例。禁止追加变更日志、日期补丁、历史版本、对话记录或新旧方案对比。历史由 Git 管理。
- 以用户确认的需求为准，核对实际实现和各端差异。区分设计要求与可用能力，避免把尚未交付的功能写成已上线。保留仍然有效的兼容和数据保护规则。
- 启动、环境、端口或构建命令发生变化时同步《系统启动指南.md》，必要时更新 README 入口。
- 完成前核对两份设计中的术语、字段、边界值、权限、示例和验收场景，检查文档链接与项目配置。回复中说明同步了哪些文档及仍未验证的内容。纯格式调整或不改变设计的维护任务无需制造无关文档改动。

## RESTful 接口规范

- 所有客户端与服务端统一使用 RESTful HTTP 接口。路径以 `/api` 开头，资源集合使用复数名词，详情使用稳定资源 ID，父子资源通过嵌套路径表达。库存操作作为仓库下的入库、销售、退货、盘点资源。
- GET 查询，POST 创建，PUT 完整更新或幂等建立关系，PATCH 局部修改，DELETE 删除或归档。禁止通过通用命令路由和请求体中的操作类型分发业务。路径决定资源身份，服务端校验账户与资源归属。
- 创建成功使用 201，读取及带响应体的更新使用 200，成功且无响应体使用 204。统一错误结构和 HTTP 状态码。写操作保留事务、重试幂等和历史数据兼容。
- 变更接口时同步更新 Gin 路由、Web 共享请求层、iOS 调用、产品开发设计和启动检查示例，验证正常、越权、重复提交和失败分支。

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
