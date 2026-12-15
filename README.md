# dsh-nav-tree — DSH 侧栏导航树 ＋ 侧栏会话管理

**中文** | [English](README.en.md) — Sidebar navigation tree and session manager for DSH

把 DeepSeek Harness（DSH）左栏浏览区原生那条「工作区 + 会话」平铺列表，替换成一棵**可折叠、可分组、可拖拽、可搜索**的导航树，并补齐**侧栏会话管理**：会话重命名、归档、置顶、复制 Session ID、打开工作区文件夹。

> 搜索关键词：DSH 侧栏导航树 · 侧栏会话管理 · sidebar navigation tree · sidebar session management · session manager · workspace tree · 折叠 / 分组 / 拖拽 / 搜索 / 多语言（中文 · English · 日本語 · Español · Français · Deutsch · Русский · Português）。

这是一个 DSH 的 UI 插件（Host 半 + 浏览器半两片），**零 npm 依赖、无构建步骤**：仓库里的 JS 源码就是产物，clone 下来就能装。

---

## 功能

| 能力 | 说明 |
|---|---|
| 双视图 | 「树」与「平铺」一键切换；平铺视图保留原生那种扁平列表 |
| 折叠 / 水位 | 每个节点默认只显示**最近 5 个**会话；「展开其余 N 个」每次 +3；折叠一次即复位回 5 条。折叠态行尾显示「最近 <标题> · <时间>」预告 |
| 搜索 | 跨层级过滤，未归类里的会话也参与；搜索态自动展开 |
| 分组 | 新建 / 改名 / 删除（删除为两步确认 + 6 秒内可撤销）；分组可**绑定**到某个工作区 |
| 拖拽 | 会话拖入分组、拖到「未归类」清归属，拖拽时有插入线定序；工作区节点本身也能拖（显示父 override） |
| 排序 | 置顶优先 + `updatedAt` 倒序（完全按时间，新建会话直接落第 1 位） |
| 色标 | 分组 / 工作区可手动选色，随状态落盘 |
| 会话行内动作 | 归档、置顶、重命名、复制会话 ID、`⋯` 菜单 |
| 打开工作区文件夹 | 工作区行、以及已绑定工作区的分组行，行尾悬停出 📂：点一下在系统资源管理器打开该目录（走 DSH 自带 `desktopFiles`，零落盘、不改会话属性；没有实体目录的行不出现该入口） |
| 顶部聚合三块 | 「正在运行」→「近期会话」（24h 窗口，最多 5 条）→「置顶」，均跨工作区聚合、可折叠；运行 / 近期块按状态实时进出，不改会话属性，点击进入原会话 |
| 目录推导 | 工作区按目录前缀自动挂载成父子（行尾 chip 标注「按目录自动挂载」）；有全局开关可关 |
| 状态落盘 | 折叠状态、视图模式、分组与归属、颜色、推导开关随 Host 存储持久化（跨刷新、跨重启） |
| 多语言 | 界面文案与插件卡片元数据都走 DSH 客户端 locale 服务，随「设置 → 通用 → 语言」即时切换：中文 / English / 日本語 / Español / Français / Deutsch / Русский / Português（六门外语为初稿译文） |
| 纯增量 | **不写**工作台数据文件，**不改**DSH 自带的工作区 / 会话注册表；禁用插件只丢展示状态，原生导航照旧 |

---

## 安装

### 方式 A：一键脚本（推荐）

```bash
git clone https://github.com/Saxon-Zeng/dsh-nav-tree.git
cd dsh-nav-tree
node scripts/install.mjs
```

脚本做的事与手工安装完全一致（幂等，可反复跑）：

1. 在 DSH profile 的 `package.json` → `dependencies` 写入 `"@saxonzeng/dsh-nav-tree": "link:<本仓库>/plugin"`；
2. 在同文件的 `dsh.profile.bundles` 追加 `"@saxonzeng/dsh-nav-tree"`；
3. 在 profile 的 `node_modules/@saxonzeng/dsh-nav-tree` 建一个目录 junction / symlink 指向本仓库的 `plugin/`。

常用参数：

| 参数 | 作用 |
|---|---|
| `--profile <name>` | 装进指定 profile（默认优先 `desktop`，否则取唯一的那个） |
| `--all` | 装进全部 profile |
| `--copy` | 把文件**复制**进 `node_modules`（而不是建链接），适合 clone 目录会被挪走 / 不能建链接的情况 |
| `--dry-run` | 只打印计划，不落任何盘 |
| `--uninstall` | 卸载：还原上面两处配置并删除链接 |
| `--dsh-home <dir>` | 指定 DSH 主目录（默认 `~/.dsh`，也可用环境变量 `DSH_HOME`） |

> 脚本会先在 profile 目录留一份 `package.json.nav-tree.bak` 备份再改写，且只增删本插件那两行，其余内容零改动。

### 方式 B：手动安装

1. 编辑 `<DSH 主目录>/profiles/<profile>/package.json`：

```jsonc
{
  "dependencies": {
    "@saxonzeng/dsh-nav-tree": "link:<本仓库绝对路径>/plugin"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@saxonzeng/dsh-nav-tree"
      ]
    }
  }
}
```

2. 建链接（Windows 用目录 junction；括号内为管理员权限更宽松的替代写法）：

```powershell
New-Item -ItemType Junction `
  -Path "<DSH 主目录>\profiles\<profile>\node_modules\@saxonzeng\dsh-nav-tree" `
  -Target "<本仓库绝对路径>\plugin"
```

```bash
# macOS / Linux
ln -s "<本仓库绝对路径>/plugin" "<DSH 主目录>/profiles/<profile>/node_modules/@saxonzeng/dsh-nav-tree"
```

### 安装后：完全重启 DSH Desktop

Host 那一行**当场生效**（插件列表里立刻能看到 bundle），但**浏览器侧的模块图是在 Host 启动时装配的**：

- 首次安装后**必须完全退出并重新启动 DSH Desktop**，只按 `Ctrl+R` 刷新页面**不够**；
- 装好之后改 `plugin/client.js` 则不需要重启，HMR 会即时推送（界面没变化先 `Ctrl+R`）；
- 改 `plugin/index.js`（Host 半）必须完全重启。

---

## 验证安装

1. 完全重启后，左栏浏览区应出现可折叠的「工作区」树（右上角有「树 / 平铺」切换）；
2. DSH 插件管理里能看到 bundle `@saxonzeng/dsh-nav-tree`，状态 `enabled`、来源指向本仓库 `plugin/` 目录；
3. 首次运行会自动生成状态文件（见下节）。若左栏没变化，先看 DSH 日志里有没有 `nav-tree` 相关报错。

---

## 卸载

```bash
node scripts/install.mjs --uninstall
```

或手工反向操作：删掉 profile 里那两行配置、删掉 `node_modules/@saxonzeng/dsh-nav-tree` 链接，然后完全重启 DSH Desktop。

---

## 数据与隐私

- 状态只写在**本机** DSH 存储里：`<DSH 主目录>/storages/nav_tree/state/sidebar.json`（单表单键，内容为折叠状态 / 视图模式 / 分组 / 会话归属 / 颜色 / 推导开关）；
- 插件**不联网**、不读取仓库外的文件；浏览器半只走 DSH 已认证的同源通道 `GET/PUT /api/nav-tree/state` 读写上述状态；
- 删掉那个状态文件即恢复出厂视图（分组与归属会丢，工作区与会话本身不受影响）。

---

## 目录结构

```
plugin/                插件包本体
  package.json         清单（含 description / keywords / icon / engines.dsh）
  index.js             Host 半：nav_tree 存储域 + /api/nav-tree/state
  client.js            浏览器半：接管 sidebar.workspaces 的导航树（界面文案的 8 语字典也在其中）
  cordis.patch.yml     bundle 补丁（一行 insert）
  locale/*.json        插件卡片元数据（title / description / detail），8 种语言
  docs/DETAIL*.md      插件详情页（每种语言一份，正文只有一张图）
  docs/preview.svg     详情页配图（无文字，8 语共用）
  icon.svg             插件图标
scripts/install.mjs    一键安装脚本
README.md              本文件（中文）
README.en.md           英文 README
LICENSE                MIT
```

> 开发资料（方案文档 `docs/`、可点击原型 `prototype/`、校验脚本 `tools/`、临时产物 `tmp/`、历史备份 `*.bak`）**不随仓库发布**，已在 `.gitignore` 中排除。

---

## 已知限制

- 插件占用的是 `sidebar.workspaces` 座位（`replaceRisk: shadows-shipped-ui`），会**遮蔽 DSH 自带的工作区浏览组件**。DSH 升级若改动该座位契约，可能需要适配；升级后若左栏异常，按上面的卸载步骤即可恢复原生导航。
- 目前只在 **DSH Desktop（Windows + Node ≥22）** 上实测；其他形态未验证。
- 版本 `0.2.0`（本版加入多语言与插件元数据），仍在迭代：新增功能以「只改 `client.js`」为主，Host 半改动较少。

---

## License

[MIT](LICENSE) © 2026 Saxon Zeng
