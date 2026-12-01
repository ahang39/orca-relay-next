# 部署与运维

[English](deployment.md) | 简体中文

## 使用 GitHub 镜像部署

按[快速部署](../README.zh-CN.md#快速部署)操作即可。`docker compose pull` 自动下载对应架构的公开 Auth、Relay、Guard 镜像，不需要注册表登录，也不需要本地编译。三个镜像使用相同版本标签。下载 [Docker 部署包](https://github.com/ahang39/orca-relay-next/releases/latest/download/orca-relay-next-docker.zip)，或使用源码仓库的 [docker/](../docker/) 目录。初始化后运行目录只需 `compose.yaml` 和私有 `.env`；发布包默认锁定已验证的同一组镜像。

| 配置项 | 含义 |
|---|---|
| `IMAGE_PREFIX` | `ghcr.io/ahang39/orca-relay-next` |
| `IMAGE_TAG` | `latest` 或三镜像一致的已发布构建标签 |
| `AUTH_ORIGIN`、`RELAY_ORIGIN` | 两个 HTTPS 公网地址，不带末尾斜杠 |
| `AUTH_PASSWORD` | 自动生成的桌面端登录密码 |
| `AUTH_ALLOWED_RELAY_HOSTS` | 逗号分隔的可信桌面主机公钥 ID |
| `AUTH_ENROLLMENT_UNTIL` | 空或已过期为锁定；未来 RFC3339 时间为临时开放 |
| `AUTH_SIGNING_KEY`、`ASSIGNMENT_SIGNING_KEY` | 初始化生成的签名材料，需要保密并持久保存 |
| `AUTH_PORT`、`RELAY_PORT` | 宿主机回环端口，默认 18970、18971 |

在解压后的部署目录（或 `docker/`）执行 `python3 init.py`，脚本需要同目录下的 `.env.example`，不会覆盖已有 `.env`。在自己的服务器终端可用 `grep '^AUTH_PASSWORD=' .env` 查看密码，不要将输出粘贴到 Issue 或聊天中。

## HTTPS 反向代理

Caddy 运行于 Docker 宿主机时的示例（替换域名）：

```caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:18970
}
relay.example.com {
    reverse_proxy 127.0.0.1:18971
}
```

确认 DNS、可信 HTTPS 证书和 WebSocket 转发正常。如果代理也运行在容器中，请使用适当的宿主机网关或私有 Docker 网络。不要直接对外发布官方 Relay 服务端口，否则会绕过 Guard。两条公网地址（含非默认 HTTPS 端口）须与 Auth issuer 和持久化的 Relay cell 地址一致。

```sh
curl -fsS https://auth.example.com/health
curl -fsS https://relay.example.com/health
docker compose ps
```

## 桌面端配置

### macOS

先彻底退出 Orca（不要仅关闭窗口），将示例地址替换为自己的地址，然后执行：

```sh
launchctl setenv ORCA_CLOUD_API_URL https://auth.example.com
launchctl setenv ORCA_RELAY_URL https://relay.example.com
launchctl setenv ORCA_CLOUD_CLIENT_ID orca-desktop
open -a Orca
```

`launchctl setenv` 对当前登录会话生效，注销或重启后需要重新执行，也可以自行通过 LaunchAgent 持久化。

### Windows（PowerShell）

先完全退出 Orca。以下为用户级环境变量，不需要管理员权限：

```powershell
[Environment]::SetEnvironmentVariable('ORCA_CLOUD_API_URL', 'https://auth.example.com', 'User')
[Environment]::SetEnvironmentVariable('ORCA_RELAY_URL', 'https://relay.example.com', 'User')
[Environment]::SetEnvironmentVariable('ORCA_CLOUD_CLIENT_ID', 'orca-desktop', 'User')
```

注销 Windows 并重新登录，让新启动的 GUI 程序继承配置，再正常打开 Orca。旧进程可能仍保留原环境变量。

### 添加可信主机

Orca 将 `orca-e2ee-keypair.json` 保存在对应运行时/配置档案的数据目录。先启动桌面端，必要时开启移动连接功能；多配置档案应选择当前使用的密钥文件。下列命令只查找文件路径：

macOS：

```sh
find "$HOME/Library/Application Support" -name orca-e2ee-keypair.json -print 2>/dev/null
```

Windows（PowerShell）：

```powershell
Get-ChildItem -Path $env:APPDATA -Filter orca-e2ee-keypair.json -File -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
```

在对应桌面本机，用 Python 3 和 [init.py](../docker/init.py) 计算 ID（替换路径；Windows 可按安装方式将 `python3` 改为 `py -3`）：

```sh
python3 init.py host-id "/path/to/orca-e2ee-keypair.json"
```

仅将输出的 16 字符 ID 填入服务端 `.env` 的 `AUTH_ALLOWED_RELAY_HOSTS`，多个 ID 用逗号分隔。不要传输密钥文件。如果找不到密钥，先确认当前档案和移动连接功能，不要凭空生成 ID 或删除已有密钥。锁定和临时开放时均检查白名单。修改后执行 `docker compose up -d --no-deps --wait auth`。

## 龟壳模式

| 模式 | 配置 | 行为 |
|---|---|---|
| 龟壳开启（默认） | `AUTH_ENROLLMENT_UNTIL=` 或已过期 | 拒绝新登录、新邀请和新设备凭据安装；已授权设备可以重连、续期 |
| 临时配对窗口 | 未来 RFC3339 时间 | 暂时允许密码登录及配对，仍然执行主机白名单 |

**临时开放一小时**：生成截止时间：

```sh
python3 -c 'from datetime import datetime, timezone, timedelta; print((datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
```

将输出填入 `.env` 的 `AUTH_ENROLLMENT_UNTIL`，同时应用 Auth、Guard：

```sh
docker compose up -d --no-deps --wait auth guard
```

使用生成的密码登录每台可信电脑，在 Orca 的移动端配对界面生成二维码，扫码连接。确认所有预期手机连接正常。

**开启龟壳**：将 `.env` 改为 `AUTH_ENROLLMENT_UNTIL=`，再执行相同的 Compose 命令。不要为了测试锁定而退出正常工作的桌面登录；新登录本来就会被拒绝。Guard 重建时可能短暂断开连接，确认手机随后恢复。保留截止时间也会在到期时自动锁定。核对已配对设备，并等待尚未使用的邀请过期（最长十分钟）。

```sh
curl -i https://auth.example.com/v1/desktop/auth/authorize
# 预期：HTTP 403, {"error":"enrollment_locked"}
docker compose logs --tail=20 guard
# 以空截止时间重新启动的 Guard 会记录 enrollment locked=true
curl -fsS https://relay.example.com/health
```

空截止时间的锁定状态重启后仍有效。龟壳不会撤销已有登录令牌或设备凭据；丢失设备时使用 Orca 的设备撤销功能。详细安全边界见 [SECURITY.md](../SECURITY.md)。

## 升级与回滚

保留并备份 `.env` 和命名 SQLite 数据卷。需要可复现版本时，从 [Actions](https://github.com/ahang39/orca-relay-next/actions) 选择三个组件一致的已发布构建标签；滚动 `latest` 标签是依次更新的。将 `IMAGE_TAG` 改为新的完整构建标签（或 `latest` 跟随滚动版本），如新版部署包的 Compose 有变化则同步更新 `compose.yaml`，再执行：

```sh
docker compose pull
docker compose up -d --wait
docker compose ps
```

升级后检查公网健康状态、龟壳状态及已有手机连接。回滚时将 `IMAGE_TAG` 改回上一组一致版本，执行相同命令；若上游数据库结构变化，按需恢复兼容的数据备份。不要对正式数据执行 `docker compose down -v`。

## 常见问题

| 现象 | 处理方法 |
|---|---|
| `enrollment_locked`（403） | 龟壳已开启。需要新登录时临时开放窗口，并同时更新 Auth、Guard。 |
| `local_enrollment_locked` | Guard 拒绝新配对。检查截止时间以及两个服务是否应用了配置。 |
| `host_not_allowed`（403） | 在可信桌面本机重新计算当前档案的 ID，核实后更新白名单并重建 Auth。 |
| 密码错误 | 查看已有 `.env` 的密码字段，不要重新初始化或更换签名密钥。 |
| 点击授权按钮没有反应 | 使用最新修复镜像，从 Orca 重新发起登录；浏览器应与 Orca 在同一台电脑，且能访问本地回调地址。 |
| 二维码配对或重连失败 | 检查两个公网 `/health`、TLS、准确的公网地址、WebSocket 转发、客户端环境变量和 `docker compose logs --tail=100`；确认主机和设备仍获授权。 |
| 镜像拉取失败 | 检查 GHCR 包和标签、DNS 及网络连通性，三个组件使用一致的可用标签。 |

提交 Issue 时请提供 Orca 版本、操作系统、镜像标签、脱敏错误信息和复现步骤。切勿上传 `.env`、密码、令牌、二维码、密钥文件或数据库。

## 本地开发

在源码仓库执行 `python3 scripts/build.py`，然后进入 `docker/` 目录并按需初始化，配置 `IMAGE_PREFIX=orca-relay-next`、`IMAGE_TAG=local`。这是本地开发标签，不是 GHCR 包。参阅[开发与验证](../README.zh-CN.md#开发与验证)。
