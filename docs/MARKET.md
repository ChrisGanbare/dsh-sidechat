# 插件市场提交准备

## 仓库

- GitHub: <https://github.com/ChrisGanbare/dsh-sidechat>
- 公开仓库，topic：`dsh-plugin`、`deepseek-harness`、`sidechat`
- DSH 无官方中央插件商店；插件市场是用户配置的 **format 1 JSON index**。公开仓库加 `dsh-plugin` topic 会被支持自动抓取的市场索引。

## 发布版本

- 版本：`0.1.2`
- DSH：`0.2.2-rc.5`
- 平台：Windows Desktop
- 安装 target：

```text
git+https://github.com/ChrisGanbare/dsh-sidechat.git#<40-char-commit-sha>
```

市场条目应固定完整 40 位 commit SHA，不要用分支名。

## 市场索引条目所需信息

- name：`@local/dsh-sidechat`
- title：
  - zh：侧聊
  - en：Side chats
- description：
  - zh：划词或直达打开侧聊，使用原生子会话，可回传来源会话。
  - en：Open a selection or direct side chat using a native child session, then send findings back to the source session.
- author：ChrisGanbare
- repository：<https://github.com/ChrisGanbare/dsh-sidechat>
- icon：`icon.svg`
- details：README 回退（`## 使用`）
- category：建议 `productivity` / `conversation`（以目标市场目录为准）
- engines.dsh：`0.2.2-rc.5`

## 可直接使用的 format 1 索引

本仓库自带的索引文件：`market/index.json`

用户可在 DSH **插件市场 → Index sources** 添加：

```text
https://raw.githubusercontent.com/ChrisGanbare/dsh-sidechat/main/market/index.json
```

该索引条目对应当前 `0.1.2` 候选提交；发布后以 `v0.1.2` tag 指向的 commit 为准：

```text
git+https://github.com/ChrisGanbare/dsh-sidechat.git#v0.1.2
```

安装 GitHub 源码时也可直接使用 tag（发布后可用）：

```powershell
dsh plugin --profile desktop add git+https://github.com/ChrisGanbare/dsh-sidechat.git#v0.1.2
```

## 提交方式

1. 合并 `fix/blockers` 到 `main`。
2. 在合并后的 `main` 上，对**代码提交**（包含 `package.json` 0.1.2、Host/Client、测试与文档）打 tag `v0.1.2`。
3. 取 `git rev-parse "v0.1.2^{commit}"` 的完整 40 位小写 SHA；它必须是**代码提交**（例如 v0.1.1 解析为 `45364385045565b391b48dd535ef2dbaa6c33ae6`），不是标签对象 SHA，也不是更新 `market/index.json` 的元数据提交。
4. 若目标市场接受 PR：向该市场的 format 1 index 仓库提交条目；`source.commit` 必须是第 3 步解析后的代码提交 SHA（DSH format 1 不接受 tag、标签对象或元数据提交作为 `source.commit`）。Git 源码安装仍可使用 `#v0.1.2` tag。
5. 若目标市场自动抓取：确认仓库公开且带 `dsh-plugin` topic，等待索引刷新。

本仓库尚未绑定具体第三方市场 index；目标市场由用户选择。

## 本地验收

- `node --check index.js`
- `node --check client.js`
- 真实 Desktop 加载：插件管理启用 `@local/dsh-sidechat`，停用 `dsh-btw`
- 关键路径：划词气泡、child composer、保存/回传
