# Orca Relay Next

[English](README.md) | 简体中文

**安全、轻量的 Orca 自托管 Relay。你的设备，你自己的基础设施。**

[![Build](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml/badge.svg)](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ED?logo=docker&logoColor=white)](#快速部署)
[![Upstream](https://img.shields.io/badge/upstream-Orca%20Stable-blue)](https://github.com/stablyai/orca/releases/latest)

想用自己的服务器中继 Orca 桌面端与移动端，又不想把入口暴露给陌生人？**Orca Relay Next** 在官方 Relay 外层包了一套轻量的认证（**Auth**）与准入拦截（**Guard**）：只放行你预先批准的电脑；手机配对完成后即可锁死新设备接入——全程**不修改官方源码，也不用额外配置数据库**。

- **默认锁死，按需开门**：仅允许白名单内的桌面主机接入；需要绑定新手机时临时开启配对窗口，到期自动关闭。
- **紧跟官方稳定版**：自动同步最新 Orca Stable Release，不使用 Nightly 或 RC 测试版。
- **Docker Compose 一键部署**：三个多架构镜像（`amd64` / `arm64`），仅挂载一个 SQLite 数据卷。
- **零侵入解耦**：官方 Relay 保持原样运行，安全层独立维护升级，互不干扰。

## 镜像与版本

**推荐直接使用 GitHub Container Registry（GHCR）的预构建镜像部署。** 公开镜像支持 Linux `amd64` / `arm64`，无需本地编译，也无需登录镜像仓库。

| 组件 | GHCR 镜像 |
| --- | --- |
| Auth | `ghcr.io/ahang39/orca-relay-next/auth:latest` |
| Relay | `ghcr.io/ahang39/orca-relay-next/relay:latest` |
| Guard | `ghcr.io/ahang39/orca-relay-next/guard:latest` |

- **标签规则**：三个镜像共用一致的版本标签。`latest` 跟随最新通过验证的稳定构建；项目自身的 `v*` 标签用于发布固定版本。
- **生产部署建议**：三个镜像的 `latest` 是依次推送而非原子更新的。为避免跨镜像版本混用，建议统一锁定到同一个完整构建标签：`orca-vX.Y.Z-<源码版本>-r<运行ID>-<尝试次数>`。
- 查看[已发布镜像](https://github.com/ahang39?tab=packages)和[构建记录](https://github.com/ahang39/orca-relay-next/actions)，按下方[快速部署](#快速部署)启动整套服务。

## 快速部署

以下流程直接使用 GHCR 发布的镜像，只需 Compose 文件、配置模板和一次性初始化脚本。

**准备条件：**
- Docker Compose v2
- Python 3 与 OpenSSL（仅初始化时使用）
- 两个配置好 HTTPS 的反向代理域名（分别指向 Auth 和 Guard）

### 1. 初始化配置

在新的部署目录中下载三个初始化文件：

```bash
mkdir -p orca-relay-next/scripts
cd orca-relay-next
curl -fsSL https://raw.githubusercontent.com/ahang39/orca-relay-next/main/compose.yaml -o compose.yaml
curl -fsSL https://raw.githubusercontent.com/ahang39/orca-relay-next/main/.env.example -o .env.example
curl -fsSL https://raw.githubusercontent.com/ahang39/orca-relay-next/main/scripts/init.py -o scripts/init.py
python3 scripts/init.py
```

打开生成的 `.env` 文件，填写以下三项：
- `AUTH_ORIGIN`：Auth 服务的 HTTPS 域名（例如 `https://auth.example.com`）
- `RELAY_ORIGIN`：Guard / Relay 的 HTTPS 域名（例如 `https://relay.example.com`）
- `AUTH_ALLOWED_RELAY_HOSTS`：允许接入的桌面主机 ID（多台电脑用英文逗号分隔）

> [!TIP]
> **如何获取桌面主机 ID：** 在需要接入的电脑上启动 Orca，找到当前配置目录中的 `orca-e2ee-keypair.json`，如有需要在该电脑下载同一个 `scripts/init.py`，然后在**本机**运行：
> ```bash
> python3 scripts/init.py host-id /path/to/orca-e2ee-keypair.json
> ```
> **只把输出的主机 ID 填进服务端 `.env`，切勿上传或传输密钥文件本身。** 你的登录密码已自动生成，保存在 `.env` 的 `AUTH_PASSWORD` 中。

### 2. 拉取镜像并启动

```bash
docker compose pull
docker compose up -d --wait
```

在反向代理中将两个 HTTPS 域名转发到宿主机本机端口：
- **Auth**（`AUTH_ORIGIN`）→ `127.0.0.1:18970`
- **Guard**（`RELAY_ORIGIN`）→ `127.0.0.1:18971`

官方 Relay 仅在容器内部网络运行，不会对外暴露。反向代理就绪后，在电脑上配置 Orca 的云端与 Relay 环境变量即可，macOS / Windows 可直接复制的命令和密钥路径见[中文部署指南](docs/deployment.zh-CN.md#桌面端配置)。

### 3. 配对设备，随后锁死入口

服务启动后**默认禁止新登录与新设备配对**。添加手机时，按以下流程临时放行：

1. **生成截止时间**（例如 1 小时后的 UTC 时间）：

   ```sh
   python3 -c 'from datetime import datetime, timezone, timedelta; print((datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
   ```

2. **临时打开配对窗口**：将输出的时间填入 `.env` 的 `AUTH_ENROLLMENT_UNTIL`，然后重载 Auth 和 Guard：

   ```bash
   docker compose up -d --no-deps --wait auth guard
   ```

3. **登录并配对**：使用 `.env` 中的 `AUTH_PASSWORD` 登录 Orca，绑定你的手机并确认能正常连通。

4. **锁死新设备接入（龟壳模式 / Enrollment Lock）**：将 `.env` 改回 `AUTH_ENROLLMENT_UNTIL=`，再次执行上述 `docker compose up -d --no-deps --wait auth guard` 命令（也可以等截止时间到了自动锁定）。

   - **不受影响**：已配对的设备仍可正常重连与续期。
   - **全部拦截**：任何新登录、新邀请以及新设备凭据安装都会被直接拒绝。
   - *提示：重建 Guard 会短暂中断现有连接，完成后请确认已配对设备已恢复在线。*

5. **验证锁定状态**（替换为你的 Auth 域名）：

   ```bash
   curl -i https://auth.example.com/v1/desktop/auth/authorize
   # 预期返回：HTTP 403, {"error":"enrollment_locked"}
   ```

更多运维、升级与故障排查说明请参阅[中文部署指南](docs/deployment.zh-CN.md#龟壳模式)。**切勿直接对外暴露内部 Relay 端口。**

## 架构

```mermaid
flowchart TD
    D[Orca 桌面端] --> P[HTTPS 反向代理]
    M[Orca 移动端] --> P
    P --> A[Auth / 主机白名单]
    P --> G[Guard / 配对策略]
    G --> R[官方 Orca Relay]
    R --> S[(SQLite)]
    R -. JWKS .-> A
```

- **Auth**（仅监听 `127.0.0.1:18970`）：校验桌面主机白名单、签发登录凭据，并通过 JWKS 与 Relay 对接。
- **Guard**（仅监听 `127.0.0.1:18971`）：与 Auth 共享同一份配对截止时间，在流量进入 Relay 前执行准入拦截。
- **官方 Orca Relay**（仅容器内网可达）：完全沿用上游官方实现，负责主机密钥证明、设备凭据管理及端到端加密传输，数据持久化至单一 SQLite 卷。

## 安全边界

本项目面向**个人自托管场景**，并非多租户认证平台。完整威胁模型请阅读 [`SECURITY.md`](SECURITY.md)，使用前请了解以下边界：

- 退出登录不会立即撤销已签发的无状态刷新令牌（Refresh Token）。
- 配对锁仅控制“新设备准入”，无法防御**已信任设备本身被攻破**或**大流量 DDoS 攻击**。

## 开发与验证

GitHub Actions 每次构建都会自动解析最新的官方 Orca Stable Release，并在整条流水线中锁定同一个上游 commit。通过源码校验、Auth/Guard 单元测试以及真实 Relay 集成测试后，统一构建并推送多架构镜像（`linux/amd64`、`linux/arm64`）。

本地运行测试套件与完整集成验证：

```bash
git clone https://github.com/ahang39/orca-relay-next.git
cd orca-relay-next
node --test auth/auth.test.mjs
go -C guard test -race ./...
go -C guard vet ./...
python3 scripts/build.py
python3 tests/test_integration.py
```

- `relay/upstream.json` 保存了可复现的本地稳定版快照，可运行 `python3 relay/fetch.py --latest` 更新；CI 构建时始终重新解析最新官方稳定版。
- 集成测试会自动创建独立的临时密钥、端口与 SQLite 数据卷，跑完后自动清理。
- 当上游 Orca 通信协议发生变化时，仍建议用真实的桌面端和移动端实际验证配对流程。

## 许可证

MIT。本项目为非官方社区项目，与 Orca / Stably 无隶属关系。

上游许可证声明（官方 Orca MIT 许可证及 Gorilla WebSocket BSD 许可证）均完整保留在 [LICENSES](LICENSES/) 目录中。Relay 镜像直接使用官方 Dockerfile 构建，仅在最终分发阶段补充上游许可证文件，不修改任何 Relay 源码。
