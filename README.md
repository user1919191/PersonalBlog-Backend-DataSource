# Arena Leaderboard Sync Worker

> 分支说明：`main` 是开发分支，用于日常开发和更新；`release` 是发布分支。部署或使用发布版本请切换到 `release` 分支。

从 Hugging Face 拉取 LMArena 榜单快照，并推送到自建后端的轻量同步服务。使用 Node.js ES Modules 编写，支持 Docker 常驻运行、命令行单次同步和 GitHub Actions 手动同步。

## 项目背景

博客或模型评测站点需要定期更新 AI 模型排行。如果由业务后端直接访问上游数据源，网络波动、分页请求和重试会增加业务服务的运行负担。本项目将数据采集放到独立 Worker 中：Worker 负责获取和推送，接收端负责字段映射、校验、去重、幂等及数据库事务，前端通过业务后端查询榜单。

本仓库提供采集与推送程序，不包含博客后端、前端或数据库。使用前需要自行实现[接收接口](PRODUCTION.md)。

```text
Hugging Face Dataset Viewer API
            |
            v
     Node.js / Docker Worker
            |
            | POST JSON + X-Sync-Token + X-Payload-SHA256
            v
      自建接收后端 -> 数据库 -> 网站 / 博客
```

## 功能

- 按顺序采集 11 类榜单，默认读取 `latest` split 下的 `overall` 分类。
- 分页拉取原始行，检查空结果和分页上限，按榜单推送 JSON 快照。
- 首次启动立即同步；全部榜单成功后，默认间隔 12 小时再次同步。
- 单个榜单失败后继续处理其他榜单；本轮记为失败，默认按 15 / 30 / 60 分钟退避，下一轮重新同步全部榜单。
- 请求超时、HTTP 重试、状态文件、进程锁及心跳检查。
- 支持本地强制同步标记，以及通过后端领取、回报手动同步指令。
- Hugging Face 与接收后端可分别配置 HTTP/HTTPS 代理。
- Docker 非 root 运行、只读根文件系统、持久化卷、日志轮转和自动恢复。

## 数据源与榜单

数据集：[lmarena-ai/leaderboard-dataset](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset)。
访问接口：[Hugging Face Dataset Viewer](https://huggingface.co/docs/dataset-viewer/index)，默认服务地址为 `https://datasets-server.huggingface.co`，通过 `/filter` 分页查询。

| 榜单键 `boardKey` | HF 配置 `sourceConfig` | 类别 |
| --- | --- | --- |
| `text` | `text` | 文本 |
| `webdev` | `webdev` | 网页开发 |
| `vision` | `vision` | 视觉 |
| `text-to-image` | `text_to_image` | 文生图 |
| `image-edit` | `image_edit` | 图像编辑 |
| `text-to-video` | `text_to_video` | 文生视频 |
| `image-to-video` | `image_to_video` | 图生视频 |
| `document` | `document` | 文档 |
| `search` | `search` | 搜索 |
| `agent` | `agent` | 智能体 |
| `video-edit` | `video_edit` | 视频编辑 |

上游数据集声明采用 CC BY 4.0；使用或展示榜单时应按上游最新许可要求保留来源和署名。项目代码的 MIT 许可不替代数据许可。本项目为独立工具，与 LMArena、Hugging Face 无官方隶属关系。榜单配置和字段可能随上游调整，接收端需要兼容相应变化。

## 快速部署：Docker Compose

需要 Docker Engine / Docker Desktop 和 Docker Compose v2，以及可访问的接收后端。Worker 不开放入站端口。

1. 下载本项目或克隆你的仓库，进入项目根目录。
2. 复制配置模板：Linux/macOS 使用 `cp .env.example .env`；PowerShell 使用 `Copy-Item .env.example .env`。
3. 编辑 `.env`，填写自己的 URL 和与后端一致的 Token：

```dotenv
BLOG_ARENA_SYNC_URL=https://sync.example.com/api/internal/arena/sync
BLOG_ARENA_SYNC_TOKEN=replace-with-your-own-random-token-at-least-32-characters
SYNC_INTERVAL_HOURS=12
```

可使用以下命令生成随机 Token，再将结果分别配置到 Worker 和接收端：

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

4. 构建并启动：

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f arena-sync
```

镜像构建会执行语法检查和测试。首次全量成功后，日志出现 `Full sync completed`，`boardCount` 为 `11`。`healthy` 仅表示 Worker 心跳正常，不代表上游请求或推送已经成功。

Windows 也可以运行 `./deploy/windows/start-worker.ps1`，它会等待 Docker 就绪并启动服务。更多代理、开机恢复和运维说明见 [DOCKER_DEPLOYMENT.md](DOCKER_DEPLOYMENT.md)。

## 本地 Node.js 运行

建议使用 Node.js 22 LTS 或更新的受支持 LTS；最低要求 Node.js 20.3（使用 `--env-file` 的以下示例需要 20.6+）。

```bash
npm ci --ignore-scripts
npm run check
npm test
```

复制并配置 `.env` 后，直接运行：

```bash
# 常驻 Worker
node --env-file=.env src/worker.mjs

# 或仅同步一次，完成后退出
node --env-file=.env scripts/arena-sync.mjs
```

`npm run worker`、`npm run sync` 等命令读取进程环境变量，不自动加载 `.env`；只有 Docker Compose 的 `env_file` 或 Node 的 `--env-file` 会加载该文件。本地状态默认在 `./data`，Compose 会将其覆盖为容器内 `/app/data`。

常驻 Worker 每轮都会尝试领取后端同步指令。接收端暂未实现指令接口时会打印警告，但仍继续检查定时同步；只需一次采集时可使用单次同步脚本。

## 公网推送接口与本地、远端配置

Worker 主动向接收后端推送数据，公网接口示例为 `POST https://sync.example.com/api/internal/arena/sync`。`sync.example.com` 需要替换为自己后端的域名；此接口需要 Token 鉴权，并非匿名开放写入。本仓库实现的是调用方，接收端需按下述协议实现。

### 推送协议

请求携带 `Content-Type: application/json`、`X-Sync-Token`，以及原始请求体的 SHA-256 摘要 `X-Payload-SHA256`。每个榜单单独推送一次：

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

`rows` 示例仅用于说明结构，实际为上游原始行。接收成功时应返回 HTTP 2xx 及如下 JSON；其中 `code` 必须为数字 `200`，`data` 必须非空：

```json
{ "code": 200, "data": { "accepted": 1, "duplicated": false } }
```

常驻 Worker 还会调用以下接口，地址由推送 URL 自动推导，使用相同 Token：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| POST | `/api/internal/arena/sync` | 接收榜单快照 |
| POST | `/api/internal/arena/sync-commands/claim` | 领取后端创建的同步任务，无任务时返回 `{ "code": 200, "data": null }` |
| POST | `/api/internal/arena/sync-commands/{id}/complete` | 回报任务结果，额外携带 `X-Worker-Id` |

完整的任务请求体、响应和幂等要求见 [PRODUCTION.md](PRODUCTION.md)。

### 本地联调：Worker 与后端都在本机

先启动自己实现的接收后端，示例监听端口为 `8080`。Worker 的 `.env` 按运行方式选择地址：

| Worker 运行方式 | `BLOG_ARENA_SYNC_URL` |
| --- | --- |
| 本机 Node.js，后端也在本机 | `http://127.0.0.1:8080/api/internal/arena/sync` |
| Docker Compose，后端在宿主机 | `http://host.docker.internal:8080/api/internal/arena/sync` |

```dotenv
# 以下为本机 Node.js 示例；Docker 运行时按上表替换 URL
BLOG_ARENA_SYNC_URL=http://127.0.0.1:8080/api/internal/arena/sync
BLOG_ARENA_SYNC_TOKEN=replace-with-your-own-random-token-at-least-32-characters
SYNC_STATE_DIR=./data
```

后端必须配置同一个 Token，并允许受控的本地 HTTP 联调。Docker 访问宿主机时，后端需要监听容器可达的网卡地址，且防火墙允许相应连接；仅监听宿主机 `127.0.0.1` 通常无法被容器访问。不要把开发监听端口直接暴露到公网。

配置完成后执行 `node --env-file=.env scripts/arena-sync.mjs`，或用 `docker compose up -d --build` 启动常驻服务。

### 生产部署：本地 Worker 推送到远端后端

本地 Worker 的 `.env` 示例：

```dotenv
BLOG_ARENA_SYNC_URL=https://sync.example.com/api/internal/arena/sync
BLOG_ARENA_SYNC_TOKEN=replace-with-your-own-random-token-at-least-32-characters
SYNC_INTERVAL_HOURS=12
# HF 需要宿主机代理时启用；本机 Node.js 使用实际本机代理地址
# HF_PROXY_URL=http://host.docker.internal:7890
```

远端服务器需要部署接收后端，配置相同的共享 Token、HTTPS、上述 POST 路由和数据库。后端配置变量名由自己的实现决定；可以约定读取服务器环境变量 `BLOG_ARENA_SYNC_TOKEN`，但仅设置变量不会自动创建接口。Token 留在服务器环境或秘密管理服务中，不写进仓库。

若后端监听服务器 `127.0.0.1:8080`，可以使用 Nginx 在已有 HTTPS `server` 块中添加以下配置，覆盖快照及指令接口：

```nginx
# 放在已配置 server_name、可信证书的 HTTPS server 块内
location ^~ /api/internal/arena/ {
    client_max_body_size 2m;
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Sync-Token $http_x_sync_token;
    proxy_set_header X-Payload-SHA256 $http_x_payload_sha256;
    proxy_set_header X-Worker-Id $http_x_worker_id;
    proxy_connect_timeout 10s;
    proxy_send_timeout 180s;
    proxy_read_timeout 180s;
}
```

此示例保留原始请求路径，请求体上限按实际榜单大小调整。后端校验 Token、榜单字段和请求摘要，并处理重复推送；CDN / WAF 需允许这些路径的 POST 请求。HTTPS 在 CDN 终止时，应按受信代理拓扑配置协议转发头，不能直接照搬单层代理配置。

Worker 也可以部署在远端服务器：将同样的源码和该服务器自己的 `.env` 放入部署目录，运行 `docker compose up -d --build`。若接收端位于另一台机器，继续使用公网 HTTPS URL；若在同一宿主机，则根据网络拓扑选择容器可达的地址。无论 Worker 部署在哪里，都无需开放 Worker 入站端口。

### GitHub Actions 远端运行配置

在 GitHub 仓库进入 **Settings → Secrets and variables → Actions → New repository secret**，添加：

| Secret | 值 |
| --- | --- |
| `BLOG_ARENA_SYNC_URL` | 自己的公网 HTTPS 接口，如 `https://sync.example.com/api/internal/arena/sync` |
| `BLOG_ARENA_SYNC_TOKEN` | 与远端接收后端一致的共享 Token |

然后进入 **Actions → Arena leaderboard sync → Run workflow**。GitHub 托管 Runner 无法通过 `localhost` 或 `host.docker.internal` 访问你的本机后端，因此这里必须配置 Runner 可访问的接收地址。此工作流只运行单次推送，不轮询手动指令，也不读取本机 `.env` 或代理配置。

验收时同时确认 Worker 日志显示 11 个榜单完成、接收端已持久化数据。修改 Worker `.env` 后，Docker 使用 `docker compose up -d --force-recreate` 重新加载；本机 Node.js 需重启进程。修改接收端 Token 时需同步更新 Worker 和 Actions Secrets。

## 配置

以下为代码默认值；`.env.example` 对轮询、超时、重试次数等给出了更保守的部署值，以实际环境变量为准。

| 环境变量 | 代码默认值 | 说明 |
| --- | --- | --- |
| `BLOG_ARENA_SYNC_URL` | 必填 | 接收地址，路径必须以 `/sync` 结尾；生产使用 HTTPS |
| `BLOG_ARENA_SYNC_TOKEN` | 必填 | 至少 32 字符，与接收端一致 |
| `SYNC_INTERVAL_HOURS` | `12` | 距离上次全量成功的同步间隔 |
| `SYNC_POLL_INTERVAL_SECONDS` | `60` | 检查计划和领取手动指令的周期 |
| `SYNC_RETRY_BASE_MINUTES` | `15` | 失败退避起点 |
| `SYNC_RETRY_MAX_MINUTES` | `60` | 失败退避上限 |
| `SYNC_REQUEST_TIMEOUT_SECONDS` | `60` | 单次 HTTP 请求超时 |
| `SYNC_HTTP_MAX_ATTEMPTS` | `3` | 单次请求最大尝试次数 |
| `SYNC_BOARD_DELAY_SECONDS` | `1` | 榜单间隔，可设为 0 |
| `SYNC_LOCK_STALE_MINUTES` | `45` | 状态锁过期时间，应大于最长单轮执行时间 |
| `SYNC_STATE_DIR` | `./data` | 状态目录；Compose 固定为 `/app/data` |
| `SYNC_HEARTBEAT_SECONDS` | `30` | 心跳写入周期 |
| `SYNC_HEALTH_MAX_AGE_SECONDS` | `120` | 心跳过期阈值 |
| `HF_DATASET_SERVER` | `https://datasets-server.huggingface.co` | Dataset Viewer 服务 |
| `HF_DATASET_ID` | `lmarena-ai/leaderboard-dataset` | 数据集 ID，替换时需兼容现有配置和字段 |
| `HF_PAGE_SIZE` | `100` | 每页条数，最大 100 |
| `HF_MAX_PAGES` | `10` | 每榜单分页上限，最大 100 |
| `HF_PROXY_URL` | 空 | HF 代理；未设置时还会读取 `HTTPS_PROXY` / `https_proxy` |
| `BLOG_PROXY_URL` | 空 | 接收后端代理，默认直连 |

代理仅支持 `http://` 或 `https://` 地址；Docker 中访问宿主机代理可用 `http://host.docker.internal:7890`，端口按实际配置修改。

## 运维与 GitHub Actions

```bash
# 查看成功时间、失败次数、心跳和下次执行时间
docker compose exec arena-sync node scripts/inspect-state.mjs

# 请求现有 Worker 在下次轮询时同步；正在同步时不会追加任务
docker compose exec arena-sync node scripts/force-sync.mjs

# 停止服务并保留状态卷
docker compose down
```

本地查看状态可运行 `node --env-file=.env scripts/inspect-state.mjs`。不要在常驻 Worker 同步期间另开单次同步进程：单次同步脚本不使用 Worker 的状态锁。

备用工作流位于 [arena-sync.yml](.github/workflows/arena-sync.yml)，只支持 `workflow_dispatch` 手动触发。配置仓库 Actions Secrets：`BLOG_ARENA_SYNC_URL` 和 `BLOG_ARENA_SYNC_TOKEN`，再到 Actions 页面运行。工作流不会继承本地状态；避免与常驻 Worker 同时执行。

## 目录

```text
src/                    配置、传输、采集、调度、状态及指令处理
scripts/                单次同步、强制同步、状态查看、健康检查、公开导出
test/                   使用模拟响应的离线测试
deploy/windows/         Windows 启动和登录计划任务脚本
.github/workflows/      手动同步工作流
.env.example            无真实凭据的配置模板
compose.yaml            常驻服务与持久化卷配置
Dockerfile              测试与运行镜像
PRODUCTION.md           接收后端接口协议
DOCKER_DEPLOYMENT.md     部署与故障排查
```

## 公开版本与隐私

公开文件中的域名使用保留示例域名，测试数据为模拟数据。`.env`、截图、IDE 配置、依赖目录、状态、日志和常见密钥文件已配置为忽略。本机运行配置不属于公开版本。

当前分支可以直接通过 Git 提交到自己的公开仓库。`.gitignore` 会排除上述本地文件；提交前可用 `git status --short` 核对实际提交范围。不要通过网页拖入整个工作目录上传，以免绕过 Git 忽略规则。

需要另外导出源码目录时，可选择运行：

```bash
npm run export:public
```

该可选命令根据固定白名单输出到一个新的 `dist/open-source-*` 目录，不复制 `.git` 或本地配置，并生成 `PUBLIC_FILES.sha256` 文件校验清单。导出时会对已知本机路径、本地 `.env` 中的敏感值及常见凭据格式进行检查；新增公开文件需要显式更新脚本白名单。它不能替代对新加入内容的人工审查，也不影响当前分支的正常提交与推送。

运行日志和状态可能包含接收端返回的错误信息，排查问题时也应先脱敏。源码保持 `private: true`，用于防止误发布到 npm，不影响 Git 仓库开源。

## 许可

代码采用 [MIT License](LICENSE)。上游榜单数据遵循其各自许可，详情参见数据集页面。
