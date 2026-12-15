# 接收后端接口协议

本仓库不提供接收服务器。以下协议依据 Worker 的实际请求与响应校验整理，后端可自行选用技术栈实现。

## 榜单快照

`POST /api/internal/arena/sync`，实际地址通过 `BLOG_ARENA_SYNC_URL` 配置。

请求头：

- `Content-Type: application/json`
- `X-Sync-Token`：至少 32 字符的共享随机 Token。
- `X-Payload-SHA256`：原始 JSON 请求体字符串的 SHA-256 十六进制摘要。

请求体示例（`rows` 是演示行，实际字段直接来自上游）：

```json
{
  "schemaVersion": 1,
  "boardKey": "text",
  "sourceConfig": "text",
  "fetchedAt": "2026-01-01T00:00:00.000Z",
  "datasetId": "lmarena-ai/leaderboard-dataset",
  "pageCount": 1,
  "rows": [{ "model_name": "Example Model", "category": "overall" }]
}
```

Worker 要求 HTTP 成功状态、JSON 响应、数字 `code: 200` 和非空 `data`。响应示例：

```json
{
  "code": 200,
  "data": {
    "accepted": 1,
    "duplicated": false,
    "sourcePublishDate": "2026-01-01"
  }
}
```

接收端负责 Token 验证、榜单与字段校验、去重、幂等、数据存储及事务。Worker 会重试请求和整轮同步，应允许重复推送。`X-Payload-SHA256` 是传输内容摘要，不是数字签名；`fetchedAt` 每次会变化，若需跨次去重，可基于榜单及规范化后的数据内容计算业务指纹。

请求失败时，Worker 会对网络错误、408、429 和 5xx 重试，其他 4xx 直接结束该榜单尝试。部分榜单成功不会回滚已推送的数据；11 个榜单全部成功才更新本地全量成功时间。

## 手动指令

Worker 将同步 URL 结尾的 `/sync` 替换为 `/sync-commands`，在每次轮询时领取指令。以下接口均使用 `X-Sync-Token`。

### 领取

`POST /api/internal/arena/sync-commands/claim`

```json
{ "workerId": "arena-worker-example" }
```

没有任务时返回：

```json
{ "code": 200, "data": null }
```

有任务时返回：

```json
{ "code": 200, "data": { "id": 1, "status": "RUNNING" } }
```

接收端应原子领取任务，绑定 Worker ID；Worker ID 由本工具随机生成并持久化到状态目录。

### 完成

`POST /api/internal/arena/sync-commands/{id}/complete`，额外携带 `X-Worker-Id` 请求头。

```json
{ "success": true, "message": "11 个榜单同步完成" }
```

失败时 `success` 为 `false`，`message` 包含错误摘要。响应使用同样的 `{ "code": 200, "data": ... }` 格式。后端应校验任务归属，并设计任务超时回收机制；当前 Worker 不保证完成回报失败后的再次投递。

未实现指令接口时，常驻 Worker 会记录轮询警告并继续检查定时任务；单次同步脚本只调用快照接口。

## 部署要求

生产环境使用可信证书的 HTTPS，Token 仅从环境变量或秘密管理服务注入。反向代理应转发上述 POST 路径，合理设置请求体上限和超时，并将真实连接协议传给后端。后端应只信任受控反向代理提供的转发头。

本工具允许 HTTP，供本地或受控网络联调；是否强制 HTTPS 由接收端实现。本仓库不包含任何真实站点、账户、数据库结构或外部博客项目的配置。
