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

需要 Docker Compose、用于一次性初始化的 Python 3 和 OpenSSL，以及两个 HTTPS 域名。镜像发布后无需安装编译环境。

```sh
git clone https://github.com/ahang39/orca-relay-next.git
cd orca-relay-next
python3 scripts/init.py
# 编辑 .env 中的 AUTH_ORIGIN、RELAY_ORIGIN 和 AUTH_ALLOWED_RELAY_HOSTS
docker compose pull
docker compose up -d --wait
```

在每台准备授权的电脑上先启动 Orca，找到应用数据目录下的 `orca-e2ee-keypair.json`，然后在本机执行：

```sh
python3 scripts/init.py host-id /path/to/orca-e2ee-keypair.json
```

此命令只根据公钥计算主机 ID。将批准的 ID 以逗号分隔填入 `.env`，不要复制或分享密钥文件。

配置两个域名的 HTTPS 反向代理：Auth 指向 `127.0.0.1:18970`，Relay 指向 `127.0.0.1:18971`。在桌面端设置 `ORCA_CLOUD_API_URL`、`ORCA_RELAY_URL`、`ORCA_CLOUD_CLIENT_ID=orca-desktop`，重启 Orca。具体配置见[部署指南](docs/deployment.md)。

### 配对与锁定

默认禁止新登录和设备配对。临时设置 `.env` 中的 `AUTH_ENROLLMENT_UNTIL` 为未来的 RFC3339 时间，并执行 `docker compose up -d --wait auth guard`。使用初始化密码登录并绑定手机。完成后删除截止时间配置并执行同一命令，即可提前关闭配对窗口。已签发的邀请最长可存活十分钟；对外开放前核对设备并等待旧邀请过期。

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
