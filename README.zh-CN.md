# Orca Relay Next

[English](README.md) | 简体中文

**安全、轻量的 Orca 自托管 Relay。自己的设备，自己的基础设施。**

[![Build](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml/badge.svg)](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ED?logo=docker&logoColor=white)](#快速部署)
[![Upstream](https://img.shields.io/badge/upstream-Orca%20Stable-blue)](https://github.com/stablyai/orca/releases/latest)

通过自己控制的 Relay 连接 Orca 桌面端和移动端。独立的 Auth 与轻量 Guard 为官方 Relay 提供封闭式接入策略，无需修改上游源码，也不需要独立数据库。

- **封闭配对**：仅允许预先批准的桌面主机，临时配对窗口到期自动关闭。
- **跟随官方稳定版**：自动获取最新 Orca Stable Release，不使用 Nightly 或 RC。
- **Docker Compose**：三个独立镜像，面向 AMD64 / ARM64，仅一个 SQLite 数据卷。
- **低耦合**：官方 Relay 不打补丁，安全层独立维护。

## 快速部署

**无需编译，也无需 GitHub 账号。** 公开 GHCR 镜像支持 Linux `amd64` / `arm64`。准备 Docker Compose v2、用于初始化的 Python 3 和 OpenSSL，以及两个可通过反向代理访问的 HTTPS 域名。

### 1. 初始化

```sh
git clone https://github.com/ahang39/orca-relay-next.git
cd orca-relay-next
python3 scripts/init.py
```

编辑 `.env`，填写 `AUTH_ORIGIN`、`RELAY_ORIGIN` 和 `AUTH_ALLOWED_RELAY_HOSTS`（逗号分隔的可信桌面主机 ID）。在每台电脑上启动 Orca，找到当前配置档案的 `orca-e2ee-keypair.json`，在本机运行 `python3 scripts/init.py host-id /path/to/orca-e2ee-keypair.json`。只把输出的 ID 填到服务端，切勿传输密钥文件。**登录密码就是 `.env` 中的 `AUTH_PASSWORD`。**

### 2. 拉取镜像并启动

```sh
docker compose pull
docker compose up -d --wait
```

配置 HTTPS 反向代理：Auth 指向 `127.0.0.1:18970`，Guard 指向 `127.0.0.1:18971`。官方 Relay 仅在容器网络内部可达。桌面端的 macOS / Windows 环境变量命令和主机 ID 查找方法见[中文部署指南](docs/deployment.zh-CN.md#桌面端配置)。

### 3. 配对，然后开启龟壳

默认禁止新登录和配对。先生成一小时后的 UTC 截止时间：

```sh
python3 -c 'from datetime import datetime, timezone, timedelta; print((datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
```

将输出填入 `.env` 的 `AUTH_ENROLLMENT_UNTIL`，应用配置：

```sh
docker compose up -d --no-deps --wait auth guard
```

使用 `AUTH_PASSWORD` 登录 Orca，绑定手机并验证连接。**开启龟壳模式（Enrollment Lock）**：将 `.env` 改为 `AUTH_ENROLLMENT_UNTIL=`，再次执行上述命令。已配对设备仍可重连和续期；新登录、新邀请和新设备凭据安装被拒绝。配对窗口到期也会自动锁定。重建 Guard 会短暂中断连接，请确认已配对设备恢复连接。

验证锁定（替换为自己的 Auth 域名）：

```sh
curl -i https://auth.example.com/v1/desktop/auth/authorize
# HTTP 403, {"error":"enrollment_locked"}
```

完整操作、升级和故障排查见[中文部署指南](docs/deployment.zh-CN.md#龟壳模式)。不要直接暴露官方 Relay。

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

Auth 和 Guard 共享一个配对截止时间。官方 Relay 负责主机密钥证明、设备凭据及加密通信。只有 Auth 和 Guard 在宿主机回环地址发布端口，官方 Relay 仅在 Compose 内部网络可达。

## 镜像与版本

GitHub Actions 自动解析最新官方 Stable Release，并在一次流水线中固定同一个上游 commit。校验源码、运行 Auth/Guard 测试与真实 Relay 集成测试通过后，构建两个 Linux 架构的镜像。

| 组件 | GHCR 镜像 |
|---|---|
| Auth | `ghcr.io/ahang39/orca-relay-next/auth` |
| Relay | `ghcr.io/ahang39/orca-relay-next/relay` |
| Guard | `ghcr.io/ahang39/orca-relay-next/guard` |

三个镜像使用一致的版本标签。`latest` 随成功构建的 Stable 版本更新；推荐使用完整构建标签 `orca-vX.Y.Z-<源码版本>-r<运行ID>-<尝试次数>`，避免滚动标签跨镜像更新时产生版本混用。可在 [Actions](https://github.com/ahang39/orca-relay-next/actions) 和 [Packages](https://github.com/ahang39?tab=packages) 查看发布状态。

## 安全边界

本项目面向单人自托管场景。默认锁定新接入，已经授权的设备可以按协议续期。无状态刷新令牌不会因退出登录而即时撤销。可信端点被攻破及大流量拒绝服务不属于配对锁的防护范围。详见 [SECURITY.md](SECURITY.md)。

## 开发与验证

```sh
node --test auth/auth.test.mjs
go -C guard test -race ./...
go -C guard vet ./...
python3 scripts/build.py
python3 tests/test_integration.py
```

`relay/upstream.json` 记录可复现的 Stable 快照。使用 `python3 relay/fetch.py --latest` 更新本地快照；CI 会重新解析最新稳定版。集成测试使用独立的临时密钥、端口和数据卷，测试后自动清理。上游协议变化时仍需验证真实桌面端和移动端配对。

## 许可证

MIT。本项目为非官方社区项目，与 Orca / Stably 无隶属关系。[官方 Orca](https://github.com/stablyai/orca) 的 MIT 许可证及 Gorilla WebSocket 的 BSD 许可证保留在 [LICENSES](LICENSES/) 中。Relay 使用官方 Dockerfile，仅在最终镜像增加上游许可证文件，不修改 Relay 源码。
