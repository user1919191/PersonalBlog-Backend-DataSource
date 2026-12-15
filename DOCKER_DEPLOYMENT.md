# Docker 部署与运维

## 配置与启动

在项目根目录复制 `.env.example` 为 `.env`，配置自己的 `BLOG_ARENA_SYNC_URL` 和至少 32 字符的随机 `BLOG_ARENA_SYNC_TOKEN`。后端接口协议见 [PRODUCTION.md](PRODUCTION.md)。

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f arena-sync
```

Compose 不映射宿主机端口，Worker 主动访问 HF 和后端。容器以 `node` 用户运行，根文件系统只读，可写目录为状态卷和临时目录。

状态卷名为 `personalblog-arena-sync-data`，挂载到 `/app/data`，包含成功时间、重试信息、心跳、锁和随机 Worker ID。`docker compose down` 会保留它；删除卷会重置 Worker 状态。

## 代理

需要宿主机 HTTP 代理时，在 `.env` 中配置：

```dotenv
HF_PROXY_URL=http://host.docker.internal:7890
```

将端口改为实际 HTTP / mixed 端口。Compose 已包含 Linux 的 `host-gateway` 映射；代理需要允许来自 Docker 网桥的连接。`HF_PROXY_URL` 仅影响 HF 请求；接收端需要代理时另设 `BLOG_PROXY_URL`。未设置 HF 专用代理时，会回退读取 `HTTPS_PROXY` / `https_proxy`。

修改环境变量后重新创建容器：

```bash
docker compose up -d --force-recreate
```

## Windows 启动与恢复

```powershell
.\deploy\windows\start-worker.ps1
```

该脚本在 Docker 未就绪时尝试启动 Docker Desktop，最多等待 180 秒，再构建并启动服务。可通过 `-NoBuild` 跳过重新构建。

Compose 使用 `restart: unless-stopped`。Linux 需让 Docker daemon 随系统启动；Windows 可在 Docker Desktop 设置中开启登录后自动启动。需要额外的登录任务时运行：

```powershell
.\deploy\windows\install-autostart-task.ps1
# 移除该登录任务
.\deploy\windows\uninstall-autostart-task.ps1
```

计划任务默认名为 `PersonalBlog Arena Sync Worker`，使用当前机器的当前用户和仓库位置创建，无需在源码中填写账户或绝对路径。

## 日常运维

```bash
docker compose logs --tail 100 arena-sync
docker compose exec arena-sync node scripts/inspect-state.mjs
docker compose exec arena-sync node scripts/force-sync.mjs
docker compose restart arena-sync
docker compose down
```

强制同步只将状态标记为到期，由常驻 Worker 在下一轮执行；已有同步持锁时不会追加。不要同时运行单次同步脚本。更新源码后执行 `docker compose up -d --build`。

日志使用 Docker `json-file`，每个文件最大 10 MB，最多保留 3 个。健康检查仅检查心跳，验收数据应同时确认日志中的 `Full sync completed`、状态中的 `lastFullSuccessAt` 和接收端入库结果。

## 故障排查

| 现象 | 检查方向 |
| --- | --- |
| 启动退出 | URL / Token 是否配置、Token 是否至少 32 字符、URL 是否以 `/sync` 结尾 |
| HF 超时 | 网络、容器代理连通性、请求超时设置 |
| HF 429 / 5xx | 等待请求重试和整轮退避，适当增大榜单间隔 |
| 接收端 401 / 403 | Token 是否一致、HTTPS 与后端鉴权配置 |
| 接收端 404 | 接口路径或后端实现是否匹配 |
| 接收端 413 | 反向代理和后端的请求体大小限制 |
| `Cannot poll sync commands` | 指令接口是否实现；该警告本身不阻止后续定时同步 |
| 每次启动立即同步 | 状态卷是否保留、上一轮是否有榜单失败 |
| `unhealthy` | 心跳、卷权限、磁盘和进程是否正常 |

排查时不要公开 `.env` 或直接上传状态和完整日志，错误响应可能含有部署信息。
