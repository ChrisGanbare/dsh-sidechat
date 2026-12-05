# 插件市场提交准备

## 仓库

- GitHub: <https://github.com/ChrisGanbare/dsh-sidechat>
- 公开仓库，topic：`dsh-plugin`、`deepseek-harness`、`sidechat`
- DSH 无官方中央插件商店；插件市场是用户配置的 **format 1 JSON index**。公开仓库加 `dsh-plugin` topic 会被支持自动抓取的市场索引。

## 发布版本

- 版本从插件的 `package.json` 读取。市场的版本条目与对应的 Git 标签保持一致。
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
  - zh：发起侧聊，把结果带回主会话，或保存为独立会话。
  - en：Start a side chat, return findings to your main chat, or save it as a separate conversation.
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

源码安装使用对应版本的 Git 标签。`v0.2.0` 的安装指令为：

```powershell
dsh plugin --profile desktop add git+https://github.com/ChrisGanbare/dsh-sidechat.git#v0.2.0
```

## 提交方式

1. 核对候选版本、支持的 DSH 版本、使用说明和更新记录。
2. 为验收通过的**代码提交**创建版本标签。
3. 将标签解析为完整 40 位小写代码提交 SHA。市场条目固定到此提交，市场元数据更新使用后续提交。
4. 若目标市场接受 PR：向该市场的 format 1 index 仓库提交条目；`source.commit` 必须是第 3 步解析后的代码提交 SHA（DSH format 1 不接受 tag、标签对象或元数据提交作为 `source.commit`）。Git 源码安装仍可使用 `#v0.1.3` tag。
5. 若目标市场自动抓取：确认仓库公开且带 `dsh-plugin` topic，等待索引刷新。

本仓库尚未绑定具体第三方市场 index；目标市场由用户选择。

## 本地验收

- `node --check index.js`
- `node --check client.js`
- 隔离 Desktop 加载：插件管理启用 `@local/dsh-sidechat`，核对组件运行和插件详情
- 关键路径：划词、直接新建、追问、关页恢复、停止、归档、恢复、保存和回传
