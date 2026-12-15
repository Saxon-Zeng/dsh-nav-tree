/* Hand-authored Client half of @saxonzeng/dsh-nav-tree (plain JS, no build step).
 *
 * P1-a of docs/DESIGN.md §9: take over the `sidebar.workspaces` seat with a
 * real tree. Since the groups slice the model is §6's shape: `nodes` (the fixed
 * 「未归类」+ registry-derived Workspace nodes + user-made virtual groups) and
 * `placements` (`sessionId → {nodeId, order}`, one value per Session — Sessions
 * are leaves, never nodes). Sessions no Workspace claims and no placement moves
 * fall into 「未归类」. Group create/rename/delete and drag-to-group are live;
 * search and explicit ordering are still P1-b. The earlier P1-b slices are the
 * native-mirroring 「默认只显示最近 5 个会话 + 展开其余 N 个」watermark (Sessions
 * ordered by `updatedAt` recency) and the Host-side persistence of view state,
 * which now carries `nodes`/`placements` too (record v2, migrated on open).
 *
 * Seat facts verified against the live Client slot catalog
 * (`sidebar.workspaces`: single/root, owner `{wide, expandSidebar}`, hook
 * `useSectionScroller`, standard props `useWorkspaces`/`useSessions`, occupant
 * WC at priority 0) and against ui-workspace's own registration in
 * `.../@deepseek-ai/dsh-client-ui-workspace/src/client/index.ts:368`.
 */
window.__ModuleLoader__.load({
  id: '@saxonzeng/dsh-nav-tree',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Fixed bucket id for Sessions no Workspace claims (DESIGN.md §7.2). */
    const INBOX_ID = '__inbox__'
    /**
     * 片 A：「置顶」区块的折叠位键。置顶行不是节点（跨工作区的一串叶子），
     * 没有自己的 `collapsed` 位，故借同一张表存一个非节点键 —— Host 的 `booleanMap`
     * 只校验「键非空、≤200 字符、值为 true」，因此**不需要动 Host 半、不需要重启**。
     */
    const SEC_PINNED = 'sec:pinned'
    /**
     * 第七轮：「正在运行」映射区的折叠位键。运行区同样不是节点（跨工作区聚合的一串叶子），
     * 故与 `SEC_PINNED` 同一套借用口径、另记一位 —— 两块各自折叠、互不影响。
     * Host 半的 `booleanMap` 只校验「键非空、≤200 字符、值为 true」，因此零 Host 改动。
     */
    const SEC_RUNNING = 'sec:running'
    /**
     * 第八轮：「近期会话」块的折叠位键 —— 与 `SEC_RUNNING` / `SEC_PINNED` 同一套借用口径
     * （Host 半零改动、不用重启）；本块的两个口径常量也放在这里。
     */
    const SEC_RECENT = 'sec:recent'
    /** 「近期」＝**滚动 24 小时**窗口（D26：不按自然日、不按时区），判据取现成的 `session.updatedAt`。 */
    const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000
    /** 块内**硬上限 5 条**（D31：最多 5 个，没有「展开其余」）。 */
    const RECENT_MAX = 5
    /** Workspace-node ids are derived from the registry; never persisted as groups. */
    const WORKSPACE_PREFIX = 'ws:'
    /** User-made group ids; the Host half rejects this prefix on derived node ids. */
    const GROUP_PREFIX = 'g_'
    /** Defensive cap on how deep a hand-edited record can nest its groups. */
    const MAX_DEPTH = 12
    /**
     * P1-b 第一项「每个节点默认只显示最近 N 个会话」按**原生口径**对齐
     * （`@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.tsx`）：
     * 每组默认 5 条非空会话（blank 行永远显示）；「展开其余」每次再放
     * `WATERMARK_STEP` 条，剩余不足该数时一次放完。
     * 第五轮（用户 2026-12-12 拍板）：步长 5 → **3** —— 首屏仍是 5 条，之后每点一次 +3。
     * 第六轮（用户 2026-12-12 拍板，同一轮）：**展开水位不再落盘**（重开面板即回到 5 条），
     * 且**关注态抬升的水位上限压到 `WATERMARK_BASE`** —— 用户观测到「一展开就几十条」
     * （分组/工作区远超 10 条），要的是「每次重新打开/重新展开都回到 5 条」。
     * 保留 `requiredWatermark()` 这套计算（关注态仍参与），只把上限从 50 收到 5：
     * 以后要恢复「正在跑的会话自动浮出来」，把 `WATERMARK_AUTO_MAX` 调回 50 即可。
     */
    const WATERMARK_BASE = 5
    const WATERMARK_AUTO_MAX = WATERMARK_BASE
    const WATERMARK_STEP = 3
    /** 视图状态的 Host 路由，与 Host 半 `index.js` 里的前缀逐字一致。 */
    const STATE_API = '/api/nav-tree/state'
    /** 落盘去抖：连续折叠/切换只在停手后写一次。 */
    const SAVE_DEBOUNCE_MS = 400
    /** 线上形态的「该节点已全部展开」（JSON 里没有 Infinity）。 */
    const REVEAL_ALL = -1
    /**
     * 落盘记录版本；Host 半 `RECORD_VERSION` 必须同值（§6 数据模型）。
     * v5 = `derive{enabled,only}`；v6 = 分组多一个可选 `workspaceId`（第三轮：分组绑定工作区）。
     */
    const RECORD_VERSION = 6
    /** §6 `derive.only` 的名单上限，与 Host 半 `MAX_DERIVE_ONLY` 同值。 */
    const MAX_DERIVE_ONLY = 200
    /**
     * 色标调色板，与已确认原型 `prototype/app.js:12` 逐项同名同序
     * （violet/cyan/amber/emerald/rose）。具体色值在 CSS 里按明暗主题各给一档。
     */
    const COLORS = ['violet', 'cyan', 'amber', 'emerald', 'rose']
    /**
     * `wsOverride` 的「强制留在根级」哨兵值。DESIGN §7.1 的显示父 = `wsOverride` ??
     * 目录推导 ?? 根，所以「清掉覆盖」会**重新被目录推导收编**；用户把某个工作区拖到
     * 「未归类」想要的是「就放根上」，故用这个显式值表达，而不是删掉覆盖。
     * Host 半的 `overrideMap` 只校验「非空字符串、不是未归类、不自指」，它天然合法 —— 本片
     * 因此**不需要改 Host 半、不需要重启**。
     */
    const ROOT_OVERRIDE = '__root__'
    /**
     * 第十一轮（多语言）：用户可见文案走 DSH 客户端 locale 服务，命名空间 `NS`。
     * `zh` 是键集源（与改造前的 `TEXT` 逐条同值 ⇒ 中文呈现零变化），`en` 是 locale 服务
     * 要求的第二门基准语言；ja / es / fr / de / ru / pt 为初稿（PROGRESS 第十一轮）。
     * 座位注册声明 `locale: NS` ⇒ 切语言时框架重渲染本座位；下面的 `TEXT` 代理每次取值
     * 现查绑定翻译 —— 改造前那 103 处 `TEXT.x` 调用点的写法与语义都不变。
     */
    const NS = 'saxonzeng.navTree'
    const DICT = {
      zh: {
        "section": "导航树",
        "tree": "树",
        "flat": "平铺",
        "inbox": "未归类",
        "untitled": "新会话",
        "unnamed": "未命名工作区",
        "noSessions": "暂无会话",
        "expand": "展开",
        "collapse": "折叠",
        "newSession": "新建会话",
        "newGroup": "新建分组",
        "newSubgroup": "在此新建子分组",
        "newGroupPick": "新建分组 · 选择工作区",
        "bindTitle": "选择该分组的工作区",
        "bindHint": "选一个已注册工作区，或「浏览文件夹…」新建一个。分组的 + 会用这个目录新建会话。",
        "bindSearch": "搜索工作区…",
        "bindEmpty": "还没有已注册的工作区",
        "bindBrowse": "浏览文件夹…",
        "bindBusy": "正在选择…",
        "bindCancel": "取消",
        "bindCurrent": "当前",
        "bindNoPath": "（未注册）",
        "bindFailed": "选择工作区失败，请重试",
        "bindFirst": "先为该分组选择工作区",
        "bindChange": "更换该分组的工作区",
        "newSessionInGroup": "在该分组的工作区新建会话",
        "newSessionFailed": "新建会话失败，请重试",
        "openFolder": "打开工作区文件夹",
        "openFolderUnsupported": "当前环境不支持打开文件夹",
        "openFolderFailed": "打开文件夹失败，请重试",
        "openFolderFailedLog": "[nav-tree] 打开工作区文件夹失败：",
        "rename": "重命名",
        "renameSession": "重命名会话",
        "sessionRenameFailed": "[nav-tree] 重命名会话失败：",
        "sessionRenameFailedToast": "重命名失败，请重试",
        "confirmRemove": "确定要删除「{name}」吗？",
        "removeYes": "确认删除",
        "removeNo": "取消",
        "removedToast": "已删除分组「{name}」",
        "undo": "撤销",
        "removeGroup": "删除分组",
        "removeHint": "删除后其中的会话回到其工作区或「未归类」",
        "groupFallback": "分组",
        "search": "搜索会话…",
        "sectionPinned": "置顶",
        "sectionRunning": "正在运行",
        "sectionRecent": "近期会话",
        "waitingAnswer": "等待回答",
        "sectionInbox": "未归类",
        "sectionWorkspaces": "工作区",
        "noMatch": "没有匹配的会话",
        "peek": "最近",
        "guideNoGroups": "还没有分组",
        "guideNewGroup": "新建分组",
        "guideColorHint": "把工作区拖到一起即可建组；建组后行尾 🎨 可选色",
        "pinned": "已置顶",
        "pin": "置顶会话",
        "unpin": "取消置顶",
        "archive": "归档会话",
        "menu": "更多操作",
        "copyId": "复制 Session ID",
        "idCopied": "Session ID 已复制",
        "idCopyFailed": "复制失败，请重试",
        "autoChip": "按目录自动挂载",
        "manualChip": "手动改挂",
        "detachedChip": "已脱离目录",
        "restoreAuto": "恢复按目录自动挂载（清除手动改挂）",
        "derive": "推导",
        "deriveOn": "目录推导：已开启（点一下关闭，工作区全部留在根级）",
        "deriveOff": "目录推导：已关闭（点一下开启，按目录自动挂载工作区）",
        "deriveLimited": "目录推导：只对 {n} 个分支开启（点一下关闭全部推导）",
        "deriveBranch": "仅此分支：只有这个工作区参与目录推导",
        "deriveBranchOn": "仅此分支：已选中（再点一下把它移出推导名单）",
        "deriveBranchOff": "仅此分支：未选中（点一下只让它一个参与目录推导）",
        "deriveBranchIdle": "仅此分支：目录推导已整体关闭，打开后才生效",
        "color": "设置颜色",
        "colorClear": "恢复自动配色",
        "expandMore": "展开其余 {n} 个会话",
        "justNow": "刚刚",
        "open": "打开会话",
        "addWorkspace": "添加工作区",
        "addFailed": "[nav-tree] 添加工作区失败：",
        "renameFailed": "[nav-tree] 重命名工作区失败：",
        "takeoverFailed": "[nav-tree] 接管 sidebar.workspaces 失败，回落原生导航：",
      },
      en: {
        "section": "Navigation tree",
        "tree": "Tree",
        "flat": "Flat",
        "inbox": "Uncategorized",
        "untitled": "New session",
        "unnamed": "Untitled workspace",
        "noSessions": "No sessions yet",
        "expand": "Expand",
        "collapse": "Collapse",
        "newSession": "New session",
        "newGroup": "New group",
        "newSubgroup": "New subgroup here",
        "newGroupPick": "New group · Choose a workspace",
        "bindTitle": "Choose this group's workspace",
        "bindHint": "Pick a registered workspace, or create one with “Browse folder…”. The group's + starts a session in that directory.",
        "bindSearch": "Search workspaces…",
        "bindEmpty": "No registered workspaces yet",
        "bindBrowse": "Browse folder…",
        "bindBusy": "Choosing…",
        "bindCancel": "Cancel",
        "bindCurrent": "Current",
        "bindNoPath": "(not registered)",
        "bindFailed": "Choosing a workspace failed. Try again.",
        "bindFirst": "Choose a workspace for this group first",
        "bindChange": "Change this group's workspace",
        "newSessionInGroup": "Start a session in this group's workspace",
        "newSessionFailed": "Starting a session failed. Try again.",
        "openFolder": "Open workspace folder",
        "openFolderUnsupported": "This environment cannot open folders",
        "openFolderFailed": "Opening the folder failed. Try again.",
        "openFolderFailedLog": "[nav-tree] Opening the workspace folder failed:",
        "rename": "Rename",
        "renameSession": "Rename session",
        "sessionRenameFailed": "[nav-tree] Renaming the session failed:",
        "sessionRenameFailedToast": "Renaming failed. Try again.",
        "confirmRemove": "Delete “{name}”?",
        "removeYes": "Delete",
        "removeNo": "Cancel",
        "removedToast": "Deleted the group “{name}”",
        "undo": "Undo",
        "removeGroup": "Delete group",
        "removeHint": "Its sessions return to their workspace or Uncategorized.",
        "groupFallback": "Group",
        "search": "Search sessions…",
        "sectionPinned": "Pinned",
        "sectionRunning": "Running",
        "sectionRecent": "Recent sessions",
        "waitingAnswer": "Waiting for an answer",
        "sectionInbox": "Uncategorized",
        "sectionWorkspaces": "Workspaces",
        "noMatch": "No matching sessions",
        "peek": "Latest",
        "guideNoGroups": "No groups yet",
        "guideNewGroup": "New group",
        "guideColorHint": "Drag workspaces together to make a group; then pick a color at the row's 🎨",
        "pinned": "Pinned",
        "pin": "Pin session",
        "unpin": "Unpin",
        "archive": "Archive session",
        "menu": "More actions",
        "copyId": "Copy session ID",
        "idCopied": "Session ID copied",
        "idCopyFailed": "Copying failed. Try again.",
        "autoChip": "Auto-mounted by directory",
        "manualChip": "Manually re-parented",
        "detachedChip": "Detached from directory",
        "restoreAuto": "Restore directory auto-mounting (clears the manual parent)",
        "derive": "Derive",
        "deriveOn": "Directory derivation: on (click to turn off; every workspace stays at the top level)",
        "deriveOff": "Directory derivation: off (click to turn on; workspaces mount under their directory)",
        "deriveLimited": "Directory derivation: on for {n} branches (click to turn off all)",
        "deriveBranch": "This branch only: only this workspace joins directory derivation",
        "deriveBranchOn": "This branch only: selected (click again to remove it from derivation)",
        "deriveBranchOff": "This branch only: not selected (click to let only it join directory derivation)",
        "deriveBranchIdle": "This branch only: derivation is off globally, turn it on first",
        "color": "Set color",
        "colorClear": "Restore the automatic color",
        "expandMore": "Show {n} more sessions",
        "justNow": "just now",
        "open": "Open session",
        "addWorkspace": "Add workspace",
        "addFailed": "[nav-tree] Adding the workspace failed:",
        "renameFailed": "[nav-tree] Renaming the workspace failed:",
        "takeoverFailed": "[nav-tree] Failed to take over sidebar.workspaces; falling back to the native navigation:",
      },
      ja: {
        "section": "ナビゲーションツリー",
        "tree": "ツリー",
        "flat": "フラット",
        "inbox": "未分類",
        "untitled": "新しいセッション",
        "unnamed": "無題のワークスペース",
        "noSessions": "セッションはまだありません",
        "expand": "展開",
        "collapse": "折りたたむ",
        "newSession": "新しいセッション",
        "newGroup": "新しいグループ",
        "newSubgroup": "ここにサブグループを作成",
        "newGroupPick": "新しいグループ · ワークスペースを選択",
        "bindTitle": "このグループのワークスペースを選択",
        "bindHint": "登録済みのワークスペースを選ぶか、“フォルダーを参照…”で新規作成します。グループの + はそのフォルダーでセッションを開始します。",
        "bindSearch": "ワークスペースを検索…",
        "bindEmpty": "登録済みのワークスペースはまだありません",
        "bindBrowse": "フォルダーを参照…",
        "bindBusy": "選択中…",
        "bindCancel": "キャンセル",
        "bindCurrent": "現在",
        "bindNoPath": "（未登録）",
        "bindFailed": "ワークスペースの選択に失敗しました。もう一度お試しください。",
        "bindFirst": "先にこのグループのワークスペースを選択してください",
        "bindChange": "このグループのワークスペースを変更",
        "newSessionInGroup": "このグループのワークスペースでセッションを開始",
        "newSessionFailed": "セッションを開始できませんでした。もう一度お試しください。",
        "openFolder": "ワークスペースフォルダーを開く",
        "openFolderUnsupported": "この環境ではフォルダーを開けません",
        "openFolderFailed": "フォルダーを開けませんでした。もう一度お試しください。",
        "openFolderFailedLog": "[nav-tree] ワークスペースフォルダーを開けませんでした:",
        "rename": "名前を変更",
        "renameSession": "セッション名を変更",
        "sessionRenameFailed": "[nav-tree] セッション名の変更に失敗しました:",
        "sessionRenameFailedToast": "名前の変更に失敗しました。もう一度お試しください。",
        "confirmRemove": "“{name}”を削除しますか？",
        "removeYes": "削除",
        "removeNo": "キャンセル",
        "removedToast": "グループ“{name}”を削除しました",
        "undo": "元に戻す",
        "removeGroup": "グループを削除",
        "removeHint": "このグループのセッションは元のワークスペースまたは未分類に戻ります。",
        "groupFallback": "グループ",
        "search": "セッションを検索…",
        "sectionPinned": "ピン留め",
        "sectionRunning": "実行中",
        "sectionRecent": "最近のセッション",
        "waitingAnswer": "回答待ち",
        "sectionInbox": "未分類",
        "sectionWorkspaces": "ワークスペース",
        "noMatch": "一致するセッションはありません",
        "peek": "最新",
        "guideNoGroups": "グループはまだありません",
        "guideNewGroup": "新しいグループ",
        "guideColorHint": "ワークスペースをドラッグでまとめるとグループになります。色は行末の 🎨 から。",
        "pinned": "ピン留め済み",
        "pin": "セッションをピン留め",
        "unpin": "ピン留めを解除",
        "archive": "セッションをアーカイブ",
        "menu": "その他の操作",
        "copyId": "セッションIDをコピー",
        "idCopied": "セッションIDをコピーしました",
        "idCopyFailed": "コピーに失敗しました。もう一度お試しください。",
        "autoChip": "ディレクトリで自動マウント",
        "manualChip": "手動で付け替え",
        "detachedChip": "ディレクトリから分離",
        "restoreAuto": "ディレクトリの自動マウントに戻す（手動の親を解除）",
        "derive": "導出",
        "deriveOn": "ディレクトリ導出：オン（クリックでオフ。ワークスペースはすべて最上位に残ります）",
        "deriveOff": "ディレクトリ導出：オフ（クリックでオン。ワークスペースはディレクトリ配下に配置されます）",
        "deriveLimited": "ディレクトリ導出：{n} 個のブランチでオン（クリックですべてオフ）",
        "deriveBranch": "このブランチのみ：このワークスペースだけがディレクトリ導出に参加します",
        "deriveBranchOn": "このブランチのみ：選択済み（もう一度クリックで導出から外します）",
        "deriveBranchOff": "このブランチのみ：未選択（クリックでこのワークスペースだけを導出に参加させます）",
        "deriveBranchIdle": "このブランチのみ：導出は全体でオフです。先にオンにしてください",
        "color": "色を設定",
        "colorClear": "自動の色に戻す",
        "expandMore": "さらに{n}件のセッションを表示",
        "justNow": "たった今",
        "open": "セッションを開く",
        "addWorkspace": "ワークスペースを追加",
        "addFailed": "[nav-tree] ワークスペースの追加に失敗しました:",
        "renameFailed": "[nav-tree] ワークスペース名の変更に失敗しました:",
        "takeoverFailed": "[nav-tree] sidebar.workspaces の引き継ぎに失敗しました。ネイティブのナビゲーションにフォールバックします:",
      },
      es: {
        "section": "Árbol de navegación",
        "tree": "Árbol",
        "flat": "Plano",
        "inbox": "Sin categoría",
        "untitled": "Nueva sesión",
        "unnamed": "Espacio de trabajo sin título",
        "noSessions": "Aún no hay sesiones",
        "expand": "Expandir",
        "collapse": "Contraer",
        "newSession": "Nueva sesión",
        "newGroup": "Nuevo grupo",
        "newSubgroup": "Nuevo subgrupo aquí",
        "newGroupPick": "Nuevo grupo · Elegir un espacio de trabajo",
        "bindTitle": "Elige el espacio de trabajo de este grupo",
        "bindHint": "Elige un espacio de trabajo registrado, o crea uno con “Examinar carpeta…”. El + del grupo inicia una sesión en ese directorio.",
        "bindSearch": "Buscar espacios de trabajo…",
        "bindEmpty": "Aún no hay espacios de trabajo registrados",
        "bindBrowse": "Examinar carpeta…",
        "bindBusy": "Eligiendo…",
        "bindCancel": "Cancelar",
        "bindCurrent": "Actual",
        "bindNoPath": "(sin registrar)",
        "bindFailed": "No se pudo elegir el espacio de trabajo. Inténtalo de nuevo.",
        "bindFirst": "Elige primero un espacio de trabajo para este grupo",
        "bindChange": "Cambiar el espacio de trabajo de este grupo",
        "newSessionInGroup": "Iniciar una sesión en el espacio de trabajo de este grupo",
        "newSessionFailed": "No se pudo crear la sesión. Inténtalo de nuevo.",
        "openFolder": "Abrir carpeta del espacio de trabajo",
        "openFolderUnsupported": "Este entorno no puede abrir carpetas",
        "openFolderFailed": "No se pudo abrir la carpeta. Inténtalo de nuevo.",
        "openFolderFailedLog": "[nav-tree] No se pudo abrir la carpeta del espacio de trabajo:",
        "rename": "Cambiar nombre",
        "renameSession": "Cambiar nombre de sesión",
        "sessionRenameFailed": "[nav-tree] No se pudo cambiar el nombre de la sesión:",
        "sessionRenameFailedToast": "No se pudo cambiar el nombre. Inténtalo de nuevo.",
        "confirmRemove": "¿Eliminar “{name}”?",
        "removeYes": "Eliminar",
        "removeNo": "Cancelar",
        "removedToast": "Se eliminó el grupo “{name}”",
        "undo": "Deshacer",
        "removeGroup": "Eliminar grupo",
        "removeHint": "Sus sesiones vuelven a su espacio de trabajo o a Sin categoría.",
        "groupFallback": "Grupo",
        "search": "Buscar sesiones…",
        "sectionPinned": "Fijadas",
        "sectionRunning": "En ejecución",
        "sectionRecent": "Sesiones recientes",
        "waitingAnswer": "Esperando respuesta",
        "sectionInbox": "Sin categoría",
        "sectionWorkspaces": "Espacios de trabajo",
        "noMatch": "No hay sesiones coincidentes",
        "peek": "Última",
        "guideNoGroups": "Aún no hay grupos",
        "guideNewGroup": "Nuevo grupo",
        "guideColorHint": "Arrastra espacios de trabajo juntos para crear un grupo; luego elige un color en el 🎨 de la fila",
        "pinned": "Fijado",
        "pin": "Fijar sesión",
        "unpin": "Desfijar",
        "archive": "Archivar sesión",
        "menu": "Más acciones",
        "copyId": "Copiar ID de sesión",
        "idCopied": "ID de sesión copiada",
        "idCopyFailed": "La copia falló. Intentar otra vez.",
        "autoChip": "Montado automáticamente por directorio",
        "manualChip": "Reasignado manualmente",
        "detachedChip": "Separado del directorio",
        "restoreAuto": "Restaurar el montaje automático por directorio (borra el padre manual)",
        "derive": "Derivar",
        "deriveOn": "Derivación por directorio: activada (haz clic para desactivarla; todos los espacios de trabajo permanecen en el nivel superior)",
        "deriveOff": "Derivación por directorio: desactivada (haz clic para activarla; los espacios de trabajo se montan bajo su directorio)",
        "deriveLimited": "Derivación por directorio: activada para {n} ramas (haz clic para desactivar todas)",
        "deriveBranch": "Solo esta rama: solo este espacio de trabajo participa en la derivación por directorio",
        "deriveBranchOn": "Solo esta rama: seleccionada (haz clic de nuevo para quitarla de la derivación)",
        "deriveBranchOff": "Solo esta rama: no seleccionada (haz clic para que solo ella participe en la derivación por directorio)",
        "deriveBranchIdle": "Solo esta rama: la derivación está desactivada globalmente, actívala primero",
        "color": "Establecer color",
        "colorClear": "Restaurar el color automático",
        "expandMore": "Mostrar {n} más sesiones",
        "justNow": "ahora mismo",
        "open": "Abrir sesión",
        "addWorkspace": "Agregar espacio de trabajo",
        "addFailed": "[nav-tree] No se pudo agregar el espacio de trabajo:",
        "renameFailed": "[nav-tree] No se pudo cambiar el nombre del espacio de trabajo:",
        "takeoverFailed": "[nav-tree] No se pudo tomar el control de sidebar.workspaces; se recurre a la navegación nativa:",
      },
      fr: {
        "section": "Arborescence de navigation",
        "tree": "Arborescence",
        "flat": "Dans une liste",
        "inbox": "Non classées",
        "untitled": "Nouvelle séance",
        "unnamed": "Espace de travail sans titre",
        "noSessions": "Aucune séance pour l’instant",
        "expand": "Développer",
        "collapse": "Réduire",
        "newSession": "Nouvelle séance",
        "newGroup": "Nouveau groupe",
        "newSubgroup": "Nouveau sous-groupe ici",
        "newGroupPick": "Nouveau groupe · Choisir un espace de travail",
        "bindTitle": "Choisir l’espace de travail de ce groupe",
        "bindHint": "Choisissez un espace de travail enregistré ou créez-en un via “Parcourir le dossier…”. Le + du groupe y démarre une session.",
        "bindSearch": "Rechercher des espaces de travail…",
        "bindEmpty": "Aucun espace de travail enregistré pour l’instant",
        "bindBrowse": "Parcourir le dossier…",
        "bindBusy": "Sélection en cours…",
        "bindCancel": "Annuler",
        "bindCurrent": "Actuel",
        "bindNoPath": "(non enregistré)",
        "bindFailed": "La sélection de l’espace de travail a échoué. Réessayez.",
        "bindFirst": "Choisissez d’abord un espace de travail pour ce groupe",
        "bindChange": "Changer l’espace de travail de ce groupe",
        "newSessionInGroup": "Démarrer une session dans l’espace de travail de ce groupe",
        "newSessionFailed": "Le démarrage de la session a échoué. Réessayez.",
        "openFolder": "Ouvrir le dossier de l’espace de travail",
        "openFolderUnsupported": "Cet environnement ne peut pas ouvrir de dossiers",
        "openFolderFailed": "L’ouverture du dossier a échoué. Réessayez.",
        "openFolderFailedLog": "[nav-tree] Échec de l’ouverture du dossier de l’espace de travail :",
        "rename": "Renommer",
        "renameSession": "Renommer la session",
        "sessionRenameFailed": "[nav-tree] Échec du renommage de la session :",
        "sessionRenameFailedToast": "Le renommage a échoué. Réessayez.",
        "confirmRemove": "Supprimer “{name}” ?",
        "removeYes": "Supprimer",
        "removeNo": "Annuler",
        "removedToast": "Groupe “{name}” supprimé",
        "undo": "Annuler",
        "removeGroup": "Supprimer le groupe",
        "removeHint": "Ses sessions reviennent dans leur espace de travail ou “Non classées”.",
        "groupFallback": "Groupe",
        "search": "Rechercher des sessions…",
        "sectionPinned": "Épinglé",
        "sectionRunning": "En cours",
        "sectionRecent": "Sessions récentes",
        "waitingAnswer": "En attente de réponse",
        "sectionInbox": "Non classées",
        "sectionWorkspaces": "Espaces de travail",
        "noMatch": "Aucune session correspondante",
        "peek": "Récent",
        "guideNoGroups": "Aucun groupe pour l’instant",
        "guideNewGroup": "Nouveau groupe",
        "guideColorHint": "Glissez des espaces de travail ensemble pour créer un groupe ; choisissez ensuite une couleur via 🎨 sur la ligne.",
        "pinned": "Épinglé",
        "pin": "Épingler la session",
        "unpin": "Désépingler la session",
        "archive": "Archiver la session",
        "menu": "Plus d’actions",
        "copyId": "Copier l’ID de session",
        "idCopied": "ID de session copié",
        "idCopyFailed": "La copie a échoué. Réessayez.",
        "autoChip": "Monté automatiquement par dossier",
        "manualChip": "Rattaché manuellement",
        "detachedChip": "Détaché du dossier",
        "restoreAuto": "Rétablir le montage automatique par dossier (efface le parent manuel)",
        "derive": "Dériver",
        "deriveOn": "Dérivation par dossier : activée (cliquez pour désactiver ; tous les espaces de travail restent au premier niveau)",
        "deriveOff": "Dérivation par dossier : désactivée (cliquez pour activer ; les espaces de travail se montent sous leur dossier)",
        "deriveLimited": "Dérivation par dossier : activée pour {n} branches (cliquez pour tout désactiver)",
        "deriveBranch": "Cette branche seulement : seul cet espace de travail rejoint la dérivation par dossier",
        "deriveBranchOn": "Cette branche seulement : sélectionnée (cliquez à nouveau pour l’exclure de la dérivation)",
        "deriveBranchOff": "Cette branche seulement : non sélectionnée (cliquez pour que seule celle-ci rejoigne la dérivation)",
        "deriveBranchIdle": "Cette branche seulement : la dérivation est désactivée globalement, activez-la d’abord",
        "color": "Définir la couleur",
        "colorClear": "Rétablir la couleur automatique",
        "expandMore": "Afficher {n} plus de sessions",
        "justNow": "maintenant",
        "open": "Ouvrir la session",
        "addWorkspace": "Ajouter un espace de travail",
        "addFailed": "[nav-tree] Échec de l’ajout de l’espace de travail :",
        "renameFailed": "[nav-tree] Échec du renommage de l’espace de travail :",
        "takeoverFailed": "[nav-tree] Échec de la prise en charge de sidebar.workspaces ; retour à la navigation native :",
      },
      de: {
        "section": "Navigationsbaum",
        "tree": "Baum",
        "flat": "Liste",
        "inbox": "Nicht gruppiert",
        "untitled": "Neue Sitzung",
        "unnamed": "Arbeitsbereich ohne Titel",
        "noSessions": "Noch keine Sitzungen",
        "expand": "Ausklappen",
        "collapse": "Zuklappen",
        "newSession": "Neue Sitzung",
        "newGroup": "Neue Gruppe",
        "newSubgroup": "Neue Untergruppe hier",
        "newGroupPick": "Neue Gruppe · Arbeitsbereich wählen",
        "bindTitle": "Arbeitsbereich für diese Gruppe wählen",
        "bindHint": "Wählen Sie einen registrierten Arbeitsbereich oder erstellen Sie einen über “Ordner durchsuchen…”. Das + der Gruppe startet eine Sitzung in diesem Verzeichnis.",
        "bindSearch": "Arbeitsbereiche suchen…",
        "bindEmpty": "Noch keine registrierten Arbeitsbereiche",
        "bindBrowse": "Ordner durchsuchen…",
        "bindBusy": "Auswahl läuft…",
        "bindCancel": "Abbrechen",
        "bindCurrent": "Aktuell",
        "bindNoPath": "(nicht registriert)",
        "bindFailed": "Arbeitsbereich konnte nicht gewählt werden. Erneut versuchen.",
        "bindFirst": "Wählen Sie zuerst einen Arbeitsbereich für diese Gruppe",
        "bindChange": "Arbeitsbereich dieser Gruppe ändern",
        "newSessionInGroup": "Sitzung im Arbeitsbereich dieser Gruppe starten",
        "newSessionFailed": "Sitzung konnte nicht gestartet werden. Erneut versuchen.",
        "openFolder": "Arbeitsbereichsordner öffnen",
        "openFolderUnsupported": "Diese Umgebung kann keine Ordner öffnen",
        "openFolderFailed": "Ordner konnte nicht geöffnet werden. Erneut versuchen.",
        "openFolderFailedLog": "[nav-tree] Arbeitsbereichsordner konnte nicht geöffnet werden:",
        "rename": "Umbenennen",
        "renameSession": "Sitzung umbenennen",
        "sessionRenameFailed": "[nav-tree] Sitzung konnte nicht umbenannt werden:",
        "sessionRenameFailedToast": "Umbenennen fehlgeschlagen. Erneut versuchen.",
        "confirmRemove": "“{name}” löschen?",
        "removeYes": "Löschen",
        "removeNo": "Abbrechen",
        "removedToast": "Gruppe “{name}” gelöscht",
        "undo": "Rückgängig",
        "removeGroup": "Gruppe löschen",
        "removeHint": "Die Sitzungen kehren in ihren Arbeitsbereich oder zu “Nicht gruppiert” zurück.",
        "groupFallback": "Gruppe",
        "search": "Sitzungen suchen…",
        "sectionPinned": "Angepinnt",
        "sectionRunning": "Laufen",
        "sectionRecent": "Letzte Sitzungen",
        "waitingAnswer": "Warte auf Antwort",
        "sectionInbox": "Nicht gruppiert",
        "sectionWorkspaces": "Arbeitsbereiche",
        "noMatch": "Keine passenden Sitzungen",
        "peek": "Neueste",
        "guideNoGroups": "Noch keine Gruppen",
        "guideNewGroup": "Neue Gruppe",
        "guideColorHint": "Arbeitsbereiche zusammenziehen, um eine Gruppe zu erstellen; dann am 🎨 der Zeile eine Farbe wählen",
        "pinned": "Angepinnt",
        "pin": "Sitzung anheften",
        "unpin": "Lösen",
        "archive": "Sitzung archivieren",
        "menu": "Weitere Aktionen",
        "copyId": "Sitzungs-ID kopieren",
        "idCopied": "Sitzungs-ID kopiert",
        "idCopyFailed": "Der Kopiervorgang ist fehlgeschlagen. Versuchen Sie es erneut.",
        "autoChip": "Automatisch nach Verzeichnis eingehängt",
        "manualChip": "Manuell umgehängt",
        "detachedChip": "Vom Verzeichnis getrennt",
        "restoreAuto": "Automatisches Einhängen nach Verzeichnis wiederherstellen (manuelles übergeordnetes Element löschen)",
        "derive": "Ableiten",
        "deriveOn": "Verzeichnis-Ableitung: an (klicken zum Ausschalten; jeder Arbeitsbereich bleibt auf oberster Ebene)",
        "deriveOff": "Verzeichnis-Ableitung: aus (klicken zum Einschalten; Arbeitsbereiche werden unter ihrem Verzeichnis eingehängt)",
        "deriveLimited": "Verzeichnis-Ableitung: für {n} Zweige an (klicken zum Ausschalten aller)",
        "deriveBranch": "Nur dieser Zweig: nur dieser Arbeitsbereich nimmt an der Verzeichnis-Ableitung teil",
        "deriveBranchOn": "Nur dieser Zweig: ausgewählt (erneut klicken, um ihn aus der Ableitung zu entfernen)",
        "deriveBranchOff": "Nur dieser Zweig: nicht ausgewählt (klicken, damit nur er an der Verzeichnis-Ableitung teilnimmt)",
        "deriveBranchIdle": "Nur dieser Zweig: Ableitung ist global aus; zuerst einschalten",
        "color": "Farbe festlegen",
        "colorClear": "Automatische Farbe wiederherstellen",
        "expandMore": "Weitere Sitzungen anzeigen {n}",
        "justNow": "jetzt",
        "open": "Sitzung öffnen",
        "addWorkspace": "Arbeitsbereich hinzufügen",
        "addFailed": "[nav-tree] Arbeitsbereich konnte nicht hinzugefügt werden:",
        "renameFailed": "[nav-tree] Arbeitsbereich konnte nicht umbenannt werden:",
        "takeoverFailed": "[nav-tree] Übernahme von sidebar.workspaces fehlgeschlagen; Rückfall auf die native Navigation:",
      },
      ru: {
        "section": "Дерево навигации",
        "tree": "Дерево",
        "flat": "Список",
        "inbox": "Без категории",
        "untitled": "Новая сессия",
        "unnamed": "Рабочая область без названия",
        "noSessions": "Сеансов пока нет",
        "expand": "Развернуть",
        "collapse": "Свернуть",
        "newSession": "Новая сессия",
        "newGroup": "Новая группа",
        "newSubgroup": "Новая подгруппа здесь",
        "newGroupPick": "Новая группа · Выбор рабочей области",
        "bindTitle": "Выберите рабочую область группы",
        "bindHint": "Выберите зарегистрированную рабочую область или создайте её через “Обзор папки…”. Кнопка + группы создаёт сессию в этой папке.",
        "bindSearch": "Поиск рабочих областей…",
        "bindEmpty": "Зарегистрированных рабочих областей пока нет",
        "bindBrowse": "Обзор папки…",
        "bindBusy": "Выбор…",
        "bindCancel": "Отмена",
        "bindCurrent": "Текущая",
        "bindNoPath": "(не зарегистрирована)",
        "bindFailed": "Не удалось выбрать рабочую область. Повторите попытку.",
        "bindFirst": "Сначала выберите рабочую область для группы",
        "bindChange": "Сменить рабочую область группы",
        "newSessionInGroup": "Создать сессию в рабочей области группы",
        "newSessionFailed": "Не удалось создать сессию. Повторите попытку.",
        "openFolder": "Открыть папку рабочей области",
        "openFolderUnsupported": "В этой среде нельзя открывать папки",
        "openFolderFailed": "Не удалось открыть папку. Повторите попытку.",
        "openFolderFailedLog": "[nav-tree] Не удалось открыть папку рабочей области:",
        "rename": "Переименовать",
        "renameSession": "Переименовать сеанс",
        "sessionRenameFailed": "[nav-tree] Не удалось переименовать сеанс:",
        "sessionRenameFailedToast": "Не удалось переименовать. Повторите попытку.",
        "confirmRemove": "Удалить “{name}”?",
        "removeYes": "Удалить",
        "removeNo": "Отмена",
        "removedToast": "Группа “{name}” удалена",
        "undo": "Отменить",
        "removeGroup": "Удалить группу",
        "removeHint": "Её сеансы вернутся в свою рабочую область или в “Без категории”.",
        "groupFallback": "Группа",
        "search": "Поиск сеансов…",
        "sectionPinned": "Закреплённые",
        "sectionRunning": "Выполняется",
        "sectionRecent": "Недавние сеансы",
        "waitingAnswer": "Ожидание ответа",
        "sectionInbox": "Без категории",
        "sectionWorkspaces": "Рабочие пространства",
        "noMatch": "Нет подходящих сеансов",
        "peek": "Последнее",
        "guideNoGroups": "Групп пока нет",
        "guideNewGroup": "Новая группа",
        "guideColorHint": "Перетащите рабочие области, чтобы создать группу; затем выберите цвет у значка 🎨 в строке.",
        "pinned": "Закреплено",
        "pin": "Закрепить сеанс",
        "unpin": "Открепить",
        "archive": "Архивировать сеанс",
        "menu": "Ещё действия",
        "copyId": "Копировать идентификатор сеанса",
        "idCopied": "Идентификатор сеанса скопирован",
        "idCopyFailed": "Не удалось скопировать. Повторите попытку.",
        "autoChip": "Автомонтирование по каталогу",
        "manualChip": "Ручное перемещение",
        "detachedChip": "Отсоединено от каталога",
        "restoreAuto": "Вернуть автомонтирование по каталогу (снять ручное перемещение)",
        "derive": "Вывод",
        "deriveOn": "Вывод по каталогу: вкл (нажмите, чтобы выключить; все рабочие области останутся на верхнем уровне)",
        "deriveOff": "Вывод по каталогу: выкл (нажмите, чтобы включить; рабочие области монтируются под своим каталогом)",
        "deriveLimited": "Вывод по каталогу: вкл для {n} веток (нажмите, чтобы выключить все)",
        "deriveBranch": "Только эта ветка: только эта рабочая область участвует в выводе по каталогу",
        "deriveBranchOn": "Только эта ветка: выбрано (нажмите ещё раз, чтобы исключить её из вывода)",
        "deriveBranchOff": "Только эта ветка: не выбрано (нажмите, чтобы в выводе участвовала только она)",
        "deriveBranchIdle": "Только эта ветка: вывод отключён для всех, сначала включите его",
        "color": "Задать цвет",
        "colorClear": "Вернуть автоматический цвет",
        "expandMore": "Показать ещё {n} сеансов",
        "justNow": "Только что",
        "open": "Открыть сеанс",
        "addWorkspace": "Добавить рабочую область",
        "addFailed": "[nav-tree] Не удалось добавить рабочую область:",
        "renameFailed": "[nav-tree] Не удалось переименовать рабочую область:",
        "takeoverFailed": "[nav-tree] Не удалось перехватить sidebar.workspaces; переход к штатной навигации:",
      },
      pt: {
        "section": "Árvore de navegação",
        "tree": "Árvore",
        "flat": "Lista",
        "inbox": "Sem categoria",
        "untitled": "Nova sessão",
        "unnamed": "Espaço de trabalho sem título",
        "noSessions": "Ainda não há sessões",
        "expand": "Expandir",
        "collapse": "Recolher",
        "newSession": "Nova sessão",
        "newGroup": "Novo grupo",
        "newSubgroup": "Novo subgrupo aqui",
        "newGroupPick": "Novo grupo · Escolha um espaço de trabalho",
        "bindTitle": "Escolha o espaço de trabalho deste grupo",
        "bindHint": "Escolha um espaço de trabalho registrado ou crie um com “Escolher pasta…”. O + do grupo inicia uma sessão nesse diretório.",
        "bindSearch": "Buscar espaços de trabalho…",
        "bindEmpty": "Ainda não há espaços de trabalho registrados",
        "bindBrowse": "Escolher pasta…",
        "bindBusy": "Escolhendo…",
        "bindCancel": "Cancelar",
        "bindCurrent": "Atual",
        "bindNoPath": "(não registrado)",
        "bindFailed": "Falha ao escolher o espaço de trabalho. Tente novamente.",
        "bindFirst": "Escolha um espaço de trabalho para este grupo primeiro",
        "bindChange": "Alterar o espaço de trabalho deste grupo",
        "newSessionInGroup": "Iniciar uma sessão no espaço de trabalho deste grupo",
        "newSessionFailed": "Falha ao iniciar a sessão. Tente novamente.",
        "openFolder": "Abrir pasta do espaço de trabalho",
        "openFolderUnsupported": "Este ambiente não pode abrir pastas",
        "openFolderFailed": "Falha ao abrir a pasta. Tente novamente.",
        "openFolderFailedLog": "[nav-tree] Falha ao abrir a pasta do espaço de trabalho:",
        "rename": "Renomear",
        "renameSession": "Renomear sessão",
        "sessionRenameFailed": "[nav-tree] Falha ao renomear a sessão:",
        "sessionRenameFailedToast": "Falha ao renomear. Tente novamente.",
        "confirmRemove": "Excluir “{name}”?",
        "removeYes": "Excluir",
        "removeNo": "Cancelar",
        "removedToast": "Grupo “{name}” excluído",
        "undo": "Desfazer",
        "removeGroup": "Excluir grupo",
        "removeHint": "As sessões dele voltam para o respectivo espaço de trabalho ou para Sem categoria.",
        "groupFallback": "Grupo",
        "search": "Pesquisar sessões…",
        "sectionPinned": "Fixadas",
        "sectionRunning": "Em execução",
        "sectionRecent": "Sessões recentes",
        "waitingAnswer": "Esperando por resposta",
        "sectionInbox": "Sem categoria",
        "sectionWorkspaces": "Espaços de trabalho",
        "noMatch": "Nenhuma sessão correspondente",
        "peek": "Mais recente",
        "guideNoGroups": "Ainda não há grupos",
        "guideNewGroup": "Novo grupo",
        "guideColorHint": "Arraste espaços de trabalho juntos para criar um grupo; depois escolha uma cor no 🎨 da linha",
        "pinned": "Fixada",
        "pin": "Fixar sessão",
        "unpin": "Desafixar",
        "archive": "Arquivar sessão",
        "menu": "Mais ações",
        "copyId": "Copiar ID da sessão",
        "idCopied": "ID da sessão copiado",
        "idCopyFailed": "Falha na cópia. Tente novamente.",
        "autoChip": "Montado automaticamente por diretório",
        "manualChip": "Movido manualmente de pai",
        "detachedChip": "Desvinculado do diretório",
        "restoreAuto": "Restaurar a montagem automática por diretório (limpa o pai manual)",
        "derive": "Derivar",
        "deriveOn": "Derivação por diretório: ativada (clique para desativar; todos os espaços de trabalho ficam no nível superior)",
        "deriveOff": "Derivação por diretório: desativada (clique para ativar; os espaços de trabalho são montados sob seu diretório)",
        "deriveLimited": "Derivação por diretório: ativada para {n} ramificações (clique para desativar todas)",
        "deriveBranch": "Somente esta ramificação: apenas este espaço de trabalho participa da derivação por diretório",
        "deriveBranchOn": "Somente esta ramificação: selecionada (clique novamente para removê-la da derivação)",
        "deriveBranchOff": "Somente esta ramificação: não selecionada (clique para que apenas ela participe da derivação por diretório)",
        "deriveBranchIdle": "Somente esta ramificação: a derivação está desativada globalmente, ative-a primeiro",
        "color": "Definir cor",
        "colorClear": "Restaurar a cor automática",
        "expandMore": "Mostrar mais {n} sessões",
        "justNow": "agora",
        "open": "Abrir sessão",
        "addWorkspace": "Adicionar espaço de trabalho",
        "addFailed": "[nav-tree] Falha ao adicionar o espaço de trabalho:",
        "renameFailed": "[nav-tree] Falha ao renomear o espaço de trabalho:",
        "takeoverFailed": "[nav-tree] Falha ao assumir sidebar.workspaces; retornando à navegação nativa:",
      },
    }
    /** locale 服务缺席时的兜底：直接读 `zh`（与改造前同值）；apply 里换成 `ctx.locale.bind(NS)`。 */
    let translate = function (key) {
      return DICT.zh[key] === undefined ? key : DICT.zh[key]
    }
    /** 文案查表代理：`TEXT.key` 现查当前语言的翻译（未知键回落键名本身）。 */
    const TEXT = new Proxy({}, {
      get(target, key) {
        return typeof key === 'string' ? translate(key) : undefined
      },
    })

    /*
     * 图标集：与已确认原型 `prototype/app.js:14-20` 的 SVG 逐条一致（同 viewBox、
     * 同线宽、同圆角），只把写死的颜色换成本插件的主题令牌。React 走 createElement，
     * 所以这里直接建 SVG 元素树，不塞 HTML 字符串。
     */
    function svgPath(d, width) {
      return h('path', { d, fill: 'none', stroke: 'currentColor', strokeWidth: width, strokeLinecap: 'round', strokeLinejoin: 'round' })
    }
    const ICON = {
      chev: () => h('svg', { viewBox: '0 0 24 24', width: 12, height: 12 }, svgPath('M9 5l7 7-7 7', 2.2)),
      group: () => h('svg', { viewBox: '0 0 24 24', width: 14, height: 14 },
        svgPath('M12 3l8 4.5-8 4.5-8-4.5z', 1.5), svgPath('M4 12.5L12 17l8-4.5', 1.5)),
      ws: () => h('svg', { viewBox: '0 0 24 24', width: 14, height: 14 },
        h('rect', { x: 3.5, y: 7, width: 17, height: 12.5, rx: 2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
        svgPath('M9 7V5.6A1.6 1.6 0 0110.6 4h2.8A1.6 1.6 0 0115 5.6V7', 1.6)),
      inbox: () => h('svg', { viewBox: '0 0 24 24', width: 14, height: 14 },
        svgPath('M4 13.5V6.5A1.5 1.5 0 015.5 5h13A1.5 1.5 0 0120 6.5v7', 1.6),
        svgPath('M4 13.5h4l1.2 2h5.6l1.2-2h4V18a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 18z', 1.6)),
      chat: () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13 },
        svgPath('M20 12.5c0 3.6-3.6 6.5-8 6.5-1 0-2-.15-2.9-.42L5 20l1.2-3.1A6.5 6.5 0 014 12.5C4 8.9 7.6 6 12 6s8 2.9 8 6.5z', 1.6)),
      pin: () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13 },
        svgPath('M12 3.8l2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z', 1.5)),
      copy: () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13 },
        h('rect', { x: 4, y: 4.5, width: 11, height: 12.5, rx: 2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }),
        svgPath('M8.5 19.5h9A2 2 0 0019.5 17.5v-10', 1.5)),
      rename: () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13 },
        svgPath('M4.5 19.5h3.4L19 8.4a2.05 2.05 0 00-2.9-2.9L5 16.6z', 1.5),
        svgPath('M14.6 7.1l2.3 2.3', 1.5)),
      archive: () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13 },
        svgPath('M4 7.5h16v3.2H4z', 1.5),
        svgPath('M5.8 10.7V18a1.8 1.8 0 001.8 1.8h8.8A1.8 1.8 0 0018.2 18v-7.3', 1.5),
        svgPath('M10 14.4h4', 1.5)),
      // §7.1「仅此分支」（v5 `derive.only`）：一枚靶心 —— 「只有这一支参与推导」。
      target: () => h('svg', { viewBox: '0 0 24 24', width: 12, height: 12 },
        h('circle', { cx: 12, cy: 12, r: 7.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 }),
        h('circle', { cx: 12, cy: 12, r: 2.6, fill: 'currentColor' })),
    }

    /**
     * 原型的 `spacers(depth)`（`prototype/app.js:240`）：每层一个 15px 引导线格，
     * 最里层的再补一段 7px 短横刻度，让「会话挂在哪个节点下」一眼可读。
     * 缩进从 `paddingLeft` 改为真实占位元素，好让竖线在行与行之间接得上。
     */
    function spacers(depth) {
      const out = []
      for (let i = 0; i < depth; i += 1) {
        out.push(h('span', { key: 'sp' + i, 'aria-hidden': true, className: 'dnt-sp' + (i === depth - 1 ? ' tick' : '') }))
      }
      return out
    }

    /** Component-local sheet; unmount removes it with the element. */
    const CSS = `
/* 与原生 WorkspaceBrowser.module.css:19-22 同口径：区块高度按内容、上限一个视口（100cqh），
   这样节点头 ＋ 内部滚动条才是「头固定、树滚动」，而不是整列跟着面板列表一起滚。
   scrollRegion 是本插件唯一的尺寸容器（SidebarRoot.module.css:567-570）。 */
.dnt-root{display:flex;flex-direction:column;min-height:0;flex:none;max-height:100cqh}
/* 色标：5 个色相，浅色主题取深一档（在白底上可读），深色主题用原型那组柔和值。
   data-dnt-dark 由客户端读 --dsw-alias-bg-base 的亮度探测后写上。 */
.dnt-root{--dnt-violet:#7c3aed;--dnt-cyan:#0891b2;--dnt-amber:#d97706;--dnt-emerald:#059669;--dnt-rose:#e11d48}
.dnt-root[data-dnt-dark="1"]{--dnt-violet:#a78bfa;--dnt-cyan:#22d3ee;--dnt-amber:#fbbf24;--dnt-emerald:#34d399;--dnt-rose:#fb7185}
.dnt-head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 10px 6px}
.dnt-head-title{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-secondary);margin:0}
.dnt-head-right{display:flex;align-items:center;gap:4px}
.dnt-switch{display:inline-flex;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.dnt-switch button{height:22px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:22px;cursor:pointer}
.dnt-switch button:hover{color:var(--dsw-alias-label-primary)}
.dnt-switch button.is-on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dnt-add{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1;cursor:pointer}
.dnt-add:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dnt-scroll{flex:1;min-height:0;overflow-y:auto;padding:2px 6px 10px;scrollbar-width:thin}
.dnt-group{margin-bottom:2px}
.dnt-group.is-drop-target{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border-radius:8px;box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.dnt-node-row{position:relative;display:flex;align-items:center}
.dnt-nodehead{display:flex;align-items:center;gap:2px;flex:1;min-width:0;min-height:28px;padding:0 4px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600;letter-spacing:.1px;text-align:left;cursor:pointer}
.dnt-nodehead:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-nodehead-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dnt-sp{flex:0 0 15px;align-self:stretch;position:relative;border-left:1px solid var(--dsw-alias-border-l1);opacity:.85}
.dnt-sp.tick::after{content:'';position:absolute;left:0;top:50%;width:7px;height:1px;background:var(--dsw-alias-border-l1)}
.dnt-chev{flex:0 0 18px;height:18px;margin:0 1px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dnt-chev svg{transition:transform .13s ease}
.dnt-chev.open svg{transform:rotate(90deg)}
.dnt-chev.leaf{cursor:default}
.dnt-ico{flex:0 0 16px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);margin-right:6px}
.dnt-ico.group{color:var(--dsw-alias-brand-primary)}
.dnt-ico.ws{color:var(--dsw-alias-label-secondary)}
.dnt-dot{flex:0 0 7px;height:7px;border-radius:50%;margin-right:7px;background:var(--dsw-alias-state-idle-primary);opacity:.55}
.dnt-dot.is-accent,.dnt-dot.is-running{background:var(--dsw-alias-brand-primary);opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.dnt-dot.is-done{background:var(--dsw-alias-state-success-primary);opacity:1}
.dnt-row{position:relative;display:flex;align-items:center;width:100%;min-height:28px;padding-right:4px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12.5px;text-align:left;cursor:pointer;user-select:none}
.dnt-row:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-row.is-current{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.dnt-row.is-dragging{opacity:.4}
.dnt-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dnt-count{flex:0 0 auto;margin-left:6px;padding:0 6px;height:16px;display:inline-flex;align-items:center;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;font-weight:400}
.dnt-node-row .dnt-node-act{opacity:0;transition:opacity .12s ease}
.dnt-node-row:hover .dnt-node-act,.dnt-node-row:focus-within .dnt-node-act{opacity:1}
/* §7.1「仅此分支」：命中 derive.only 时**常亮**（不靠 hover），并染上品牌色以便一眼看出哪几支在推导。 */
.dnt-node-row .dnt-node-act.is-on{opacity:1;color:var(--dsw-alias-brand-primary)}
.dnt-node-row:hover .dnt-count{display:none}
.dnt-node-row:hover .dnt-peek{display:none}
/* §6 手动选色：行尾 🎨 弹出 5 色圆点 ＋「恢复自动配色」，锚在该行右下方。 */
.dnt-node-row.is-picking .dnt-node-act{opacity:1}
.dnt-node-row.is-picking .dnt-count{display:none}
.dnt-colors{position:absolute;right:4px;top:100%;z-index:30;display:flex;align-items:center;gap:4px;padding:4px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 22px rgba(0,0,0,.16)}
.dnt-color{width:16px;height:16px;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:50%;background:var(--dnt-hue,var(--dsw-alias-bg-layer-2));cursor:pointer}
.dnt-color:hover{box-shadow:0 0 0 2px color-mix(in srgb,var(--dnt-hue,var(--dsw-alias-brand-primary)) 45%,transparent)}
.dnt-color.is-on{box-shadow:0 0 0 2px var(--dnt-hue,var(--dsw-alias-brand-primary))}
.dnt-color.is-clear{display:inline-flex;align-items:center;justify-content:center;background:transparent;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:1}
.dnt-node-act{flex:none;width:20px;height:20px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1;cursor:pointer}
.dnt-node-act:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dnt-row-actions{display:flex;align-items:center;gap:2px;flex:none;margin-left:auto}
.dnt-rename{flex:1;min-width:0;height:22px;padding:0 6px;border:1px solid var(--dsw-alias-brand-primary);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600;outline:none}
.dnt-hint{display:flex;align-items:center;min-height:22px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dnt-hint-text{padding-left:24px}
.dnt-more{display:flex;align-items:center;width:100%;min-height:24px;padding:0 4px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;text-align:left;cursor:pointer}
.dnt-more:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dnt-more-text{padding-left:24px}
.dnt-rail{display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0}
.dnt-rail button{width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:15px;cursor:pointer}
.dnt-rail button:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
/* 搜索行（原型 index.html 的 searchbar：输入框 ＋ 「＋组」） */
.dnt-search{display:flex;align-items:center;gap:6px;padding:0 10px 8px}
.dnt-search-input{flex:1;min-width:0;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;outline:none}
.dnt-search-input::placeholder{color:var(--dsw-alias-label-secondary)}
.dnt-search-input:focus{border-color:var(--dsw-alias-brand-primary)}
/* 区块标题（原型「未归类」/「工作区」两条小标题） */
.dnt-sec{padding:8px 10px 2px;font-size:10.5px;font-weight:600;letter-spacing:.08em;color:var(--dsw-alias-label-secondary)}
/* 片 A：区块标题可点（置顶/未归类），内层按钮吃掉 padding，文字口径与旧标题保持一致。 */
.dnt-sec.is-toggle{padding:0}
.dnt-sec-toggle{display:flex;align-items:center;gap:2px;width:100%;padding:8px 10px 2px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;text-align:left;cursor:pointer}
.dnt-sec-toggle:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-sec-label{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
/* 片 A：折叠态下的一条「最近 …」预告（长标题以省略号收尾，不撑破节点头）。
   第三轮修复：名字（.dnt-nodehead-title）优先 —— 预热宽度给名字保底，预告最多占
   42% 并更强地收缩（flex-shrink 2）。此前两者都是 min-width:0 的可收缩项，
   预告的固有宽度把名字挤成 0（截图里「工作区名被最近会话描述覆盖」）。 */
.dnt-peek{flex:0 2 auto;min-width:0;max-width:42%;margin-left:6px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);font-size:10.5px;font-weight:400}
/* 片 B：零分组引导条。 */
.dnt-guide{display:flex;align-items:center;gap:6px;margin:2px 10px 6px;padding:6px 8px;border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dnt-guide-text{flex:1 1 auto;min-width:0}
.dnt-guide-btn{flex:none;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;cursor:pointer}
/* 会话行的相对时间（原型 time 列）与置顶星（原型 star） */
.dnt-time{flex:none;margin-left:6px;color:var(--dsw-alias-label-secondary);font-size:10.5px;font-variant-numeric:tabular-nums}
.dnt-pin{flex:none;margin-left:4px;color:var(--dsw-alias-brand-primary);line-height:1}
.dnt-row.is-blank .dnt-title{color:var(--dsw-alias-label-secondary)}
/* 节点可拖（§7.5 的组/工作区投放） */
.dnt-nodehead{cursor:grab}
.dnt-group.is-dragging{opacity:.55}
.dnt-group.is-node-target{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);border-radius:8px;box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary)}
.dnt-empty{padding:6px 10px 10px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
/* 色标点：节点点用所在色标（--dnt-hue 由行内 style 下传），会话状态点仍用状态色。
   放在 .dnt-dot.is-accent 原规则之后，同权重下后者生效。 */
.dnt-dot.is-accent{background:var(--dnt-hue,var(--dsw-alias-brand-primary));opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--dnt-hue,var(--dsw-alias-brand-primary)) 18%,transparent)}
/* 会话行内动作：默认隐形，hover / focus 出现；「已置顶」那颗常显（与原生同口径）。 */
.dnt-row .dnt-node-act{opacity:0;transition:opacity .12s ease}
.dnt-row:hover .dnt-node-act,.dnt-row:focus-within .dnt-node-act{opacity:1}
.dnt-row .dnt-node-act.is-pinned{opacity:1}
.dnt-row:hover .dnt-time{display:none}
/* 三点菜单：接管把原生那颗行尾菜单一并带走，这里手搭一个最小菜单。 */
.dnt-menu-layer{position:fixed;inset:0;z-index:40}
.dnt-menu{position:fixed;min-width:158px;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-overlay);box-shadow:0 10px 28px rgba(0,0,0,.18)}
.dnt-menu button{display:flex;align-items:center;gap:8px;width:100%;height:28px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12.5px;text-align:left;cursor:pointer}
.dnt-menu button:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-menu-ico{display:inline-flex;align-items:center;justify-content:center;width:14px;color:var(--dsw-alias-label-secondary)}
/* §7.1 目录推导的两枚 chip：自动挂载（只读）/ 手动改挂（点一下恢复自动） */
.dnt-chip{flex:none;margin-left:6px;padding:0 6px;height:15px;display:inline-flex;align-items:center;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font-size:9.5px;line-height:1;white-space:nowrap}
.dnt-chip.is-manual{cursor:pointer}
/* 第七轮：运行行的完整层级路径 chip（长名截断、hover 出全名）与「等待回答」标记 */
.dnt-chip.is-path{display:inline-block;max-width:11em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-top:1px;vertical-align:middle}
.dnt-chip.is-wait{border-color:currentColor;color:var(--dsw-alias-brand-primary);font-weight:500}
.dnt-chip.is-manual:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dnt-node-row:hover .dnt-chip{display:none}
/* 一次性提示（复制成功/失败），与原生 toast.sessionIdCopied 同口径 */
.dnt-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:50;padding:6px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.16)}
/* 删除分组的两步确认条（点 🗑 后出现，确认才真删；删除后另有「撤销」提示） */
.dnt-confirm{display:flex;align-items:center;gap:6px;padding:2px 4px 6px 22px}
.dnt-confirm-text{flex:1;min-width:0;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dnt-confirm button{flex:none;height:20px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;cursor:pointer}
.dnt-confirm button.dnt-confirm-yes{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dnt-confirm button:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
/* 会话行内改名输入框：复用节点改名那套外观，占住标题格里 */
.dnt-row .dnt-session-rename{flex:1;min-width:0;font-weight:400}
/* 一次性提示里的动作按钮（删除分组后的「撤销」） */
.dnt-toast-act{margin-left:8px;height:20px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-brand-primary);font-size:11.5px;line-height:1;cursor:pointer}
.dnt-toast-act:hover{background:var(--dsw-alias-bg-layer-1)}
/* 第三轮：分组 ↔ 工作区绑定弹框（已注册工作区列表 ＋「浏览文件夹…」）。 */
.dnt-modal-layer{position:fixed;inset:0;z-index:46;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.28)}
.dnt-modal{display:flex;flex-direction:column;width:min(420px,86vw);max-height:72vh;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 18px 44px rgba(0,0,0,.22)}
.dnt-modal-head{display:flex;flex-direction:column;gap:3px;padding:2px 4px 8px}
.dnt-modal-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dnt-modal-hint{font-size:11px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.dnt-modal-search{height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;outline:none}
.dnt-modal-search:focus{border-color:var(--dsw-alias-brand-primary)}
.dnt-modal-list{display:flex;flex:1 1 auto;flex-direction:column;gap:2px;min-height:0;margin:6px 0;overflow-y:auto}
.dnt-modal-item{display:flex;align-items:center;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.dnt-modal-item:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-modal-item.is-on{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.dnt-modal-item-main{display:flex;flex:1 1 auto;flex-direction:column;min-width:0}
.dnt-modal-item-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dnt-modal-item-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dnt-modal-item-on{flex:none;padding:0 6px;height:15px;display:inline-flex;align-items:center;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-brand-primary);font-size:9.5px;line-height:1}
.dnt-modal-empty{padding:8px 6px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dnt-modal-foot{display:flex;align-items:center;gap:6px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}
.dnt-modal-spacer{flex:1 1 auto}
.dnt-btn{height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font-size:11.5px;line-height:1;cursor:pointer}
.dnt-btn:hover{background:var(--dsw-alias-bg-layer-1)}
.dnt-btn:disabled{opacity:.55;cursor:default}
.dnt-btn.is-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
`

    /** Last path segment, without pulling a path library into the Client. */
    function basename(path) {
      if (typeof path !== 'string' || path.length === 0) return ''
      const parts = path.split(/[\\/]/).filter(part => part.length > 0)
      return parts.length > 0 ? parts[parts.length - 1] : ''
    }

    /** Row label: stored title, then the localized blank/fallback labels. */
    function sessionTitle(session) {
      if (session.blank === true) return TEXT.untitled
      const title = session.title
      return typeof title === 'string' && title.length > 0 ? title : TEXT.untitled
    }

    /** The framework's own session-list state; a missing snapshot reads as empty. */
    function sessionIndex(list) {
      const byId = (list && list.byId) || {}
      const ids = (list && list.ids) || Object.keys(byId)
      return { byId, ids }
    }

    /** 持久化分组（§6 `nodes` 里的虚拟组）→ 客户端形状；坏条目静默丢弃。 */
    function normalizeGroups(value) {
      if (!Array.isArray(value)) return []
      const out = []
      const seen = new Set()
      for (const entry of value) {
        if (entry === null || typeof entry !== 'object') continue
        const id = typeof entry.id === 'string' && entry.id.length > 0 && entry.id !== INBOX_ID && !entry.id.startsWith(WORKSPACE_PREFIX) ? entry.id : undefined
        const title = typeof entry.title === 'string' ? entry.title.trim() : ''
        if (id === undefined || title.length === 0 || seen.has(id)) continue
        seen.add(id)
        out.push({
          id,
          title,
          parentId: typeof entry.parentId === 'string' && entry.parentId.length > 0 ? entry.parentId : null,
          order: Number.isInteger(entry.order) && entry.order >= 0 ? entry.order : out.length,
          // §6 的 `color`（violet/cyan/amber/emerald/rose）：客户端用来定色标，缺省自动轮转。
          color: typeof entry.color === 'string' && COLORS.includes(entry.color) ? entry.color : undefined,
          // §6 的 `workspaceId`（v6）：这个分组绑定的 DSH 工作区 —— 分组行的 + 用它建会话。
          // 与 Host `groupList` 同口径：非空字符串、上限 200；其余一律当「没绑过」。
          workspaceId: typeof entry.workspaceId === 'string' && entry.workspaceId.length > 0 && entry.workspaceId.length <= 200
            ? entry.workspaceId
            : undefined,
        })
      }
      return out
    }

    /** 持久化 `placements` → `{sessionId: {nodeId, order}}`；「未归类」不是 placement（§7.2）。 */
    function normalizePlacements(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
      const out = {}
      for (const [sessionId, entry] of Object.entries(value)) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
        const nodeId = typeof entry.nodeId === 'string' && entry.nodeId.length > 0 && entry.nodeId !== INBOX_ID ? entry.nodeId : undefined
        if (nodeId === undefined) continue
        out[sessionId] = { nodeId, order: Number.isInteger(entry.order) && entry.order >= 0 ? entry.order : 0 }
      }
      return out
    }

    /** 同级排序：`order` 升序，同序按 id 定序（与本文件既有定序风格一致）。 */
    function compareNodes(a, b) {
      if (a.order !== b.order) return a.order - b.order
      return a.id < b.id ? -1 : 1
    }

    /**
     * 手动改挂的显示父（DESIGN §6 `wsOverride`：`{workspaceId: nodeId}`）。
     * 只影响**显示父**，不动磁盘目录、不改 DSH 注册表；自指条目直接丢弃。
     */
    function normalizeOverrides(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
      const out = {}
      for (const [workspaceId, nodeId] of Object.entries(value)) {
        if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) continue
        if (typeof nodeId !== 'string' || nodeId.length === 0 || nodeId === INBOX_ID) continue
        if (nodeId === WORKSPACE_PREFIX + workspaceId) continue
        out[workspaceId] = nodeId
      }
      return out
    }

    /**
     * §6 `derive.only`（v5）：分支白名单。与 Host `wsIdList` 同一口径 —— 只收 `ws:` 前缀
     * 字符串、去重、上限 200，非法项一律丢。多一步**排序**：落盘与同值比较都用稳定序，
     * 免得「点选先后不同、内容却相同」被当成两次状态变化反复写回。
     */
    function normalizeOnly(value) {
      if (!Array.isArray(value)) return []
      const kept = []
      const seen = new Set()
      for (const entry of value) {
        if (kept.length >= MAX_DERIVE_ONLY) break
        if (typeof entry !== 'string' || entry.length === 0 || !entry.startsWith(WORKSPACE_PREFIX)) continue
        if (seen.has(entry)) continue
        seen.add(entry)
        kept.push(entry)
      }
      return kept.sort()
    }

    /**
     * §7.1 的推导设置（v5 起为 `{enabled, only}`）。**迁移口径与 Host 半边逐字一致**：
     * 布尔（v4 及以前）读成 `{enabled: <该布尔>, only: []}`；缺省、以及任何非 `false`
     * 的怪值都按「开着」处理 —— 不猜用户意图。
     */
    function normalizeDerive(value) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        return { enabled: value.enabled !== false, only: normalizeOnly(value.only) }
      }
      return { enabled: value !== false, only: [] }
    }

    /**
     * 相对时间，口径与原生 `relativeTime`（`Rows.tsx:154` 经 `timeLabel`）一致：
     * 刚发生=「刚刚」，一分钟内按秒、其后按分/小时/天。
     */
    function relativeTime(updatedAt, now) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return ''
      const seconds = Math.max(0, Math.round((now - updatedAt) / 1000))
      if (seconds < 60) return TEXT.justNow
      const minutes = Math.round(seconds / 60)
      if (minutes < 60) return minutes + 'm'
      const hours = Math.round(minutes / 60)
      if (hours < 24) return hours + 'h'
      const days = Math.round(hours / 24)
      if (days < 30) return days + 'd'
      return Math.round(days / 30) + 'mo'
    }

    /** 路径规范化：Windows 反斜杠统一成 `/`、去掉尾部斜杠、大小写不敏感比较。 */
    function normalizedPath(path) {
      if (typeof path !== 'string' || path.length === 0) return ''
      return path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    /**
     * DESIGN §7.1 的**目录推导**（P2：IM 成员工作区自动挂到 IM 下）：显示父 = 另一个工作区，
     * 且它的路径是本工作区路径的**严格目录前缀**（后一字符必须是分隔符，免得 `im2` 被当成
     * `im` 的子目录）。多个候选时取**最长前缀**（= 最近的那个祖先）。自己或等长的排除。
     */
    function directoryParent(node, workspaces) {
      const own = normalizedPath(node.path)
      if (own.length === 0) return undefined
      let best
      let bestLength = 0
      for (const candidate of workspaces) {
        if (candidate.id === node.id) continue
        const other = normalizedPath(candidate.path)
        if (other.length === 0 || other.length >= own.length) continue
        if (own.slice(0, other.length) !== other) continue
        if (own.charAt(other.length) !== '/') continue
        if (other.length > bestLength) { best = candidate; bestLength = other.length }
      }
      return best
    }

    /** 某个已建节点的祖先链（用于「不能把节点拖进自己的子树」这道闸）。 */
    function ancestorChain(nodes, nodeId) {
      const byId = new Map(nodes.map(node => [node.id, node]))
      const chain = []
      const seen = new Set([nodeId])
      let cursor = byId.get(nodeId)
      while (cursor !== undefined && cursor.parentId !== null && cursor.parentId !== undefined) {
        if (seen.has(cursor.parentId)) break
        seen.add(cursor.parentId)
        chain.push(cursor.parentId)
        cursor = byId.get(cursor.parentId)
      }
      return chain
    }

    /** 某分组 + 其全部后代（删除分组时用；环由有界轮数兜住）。 */
    function descendantsOf(groups, nodeId) {
      const doomed = new Set([nodeId])
      for (let pass = 0; pass <= groups.length; pass += 1) {
        for (const group of groups) {
          if (!doomed.has(group.id) && group.parentId !== null && doomed.has(group.parentId)) doomed.add(group.id)
        }
      }
      return doomed
    }

    /**
     * DESIGN.md §6 的 `nodes` ＋ `placements`（**会话是叶子**、`placements[sessionId]` 单值）。
     *
     * 树视图落点 = `placements[sid]` 指向的节点 ?? 工作区认领的节点 ?? 「未归类」；
     * placement 指向已消失的节点时回落到认领落点 —— 绝不静默丢会话。
     * 平铺视图忽略分组与 placement（§7.3「同一批数据按工作区平铺」），
     * 故每个节点另存一份 `flat`，两种视图共用同一批会话。
     */
    function buildModel(workspaceItems, archivedIds, list, tree) {
      const { byId, ids } = sessionIndex(list)
      // 第七轮「正在运行」判据要用状态快照（`useSessionStatus(s => s)`），随视图输入一起传进来；
      // 它一变就重算模型 ⇒ 界面跟着重渲（无轮询、无定时器，§7.13）。
      const statuses = tree === undefined ? undefined : tree.statuses
      const archived = new Set(archivedIds || [])
      const groups = normalizeGroups(tree === undefined ? undefined : tree.nodes)
      const placements = normalizePlacements(tree === undefined ? undefined : tree.placements)
      const overrides = normalizeOverrides(tree === undefined ? undefined : tree.wsOverride)
      // 置顶集合与搜索词都是**纯视图输入**，不改变落盘形状（§7.4 / 原生 `pinnedSessionIds`）。
      const pinned = tree !== undefined && tree.pinned instanceof Set ? tree.pinned : new Set()
      const query = tree !== undefined && typeof tree.query === 'string' ? tree.query.trim().toLowerCase() : ''
      // 片 A「当前路径默认展开」：当前面板里的会话 → 它的祖先链在**视图层**强制展开。
      // 只读一个 id，不改记录：`collapsed` 照旧是用户的显式折叠意图，由调用方用
      // `userToggled` 决定这次挂载要不要豁免（手动折叠优先于自动展开）。
      const currentSessionId = tree !== undefined && typeof tree.currentId === 'string' ? tree.currentId : undefined
      // §7.1 的推导设置（v5 起为 `{enabled, only}`）：缺省 = 「开着、不限分支」（老记录只有
      // 这一种行为）。`enabled:false` 时**整步推导跳过**，`wsOverride` 与 `__root__` 哨兵语义
      // 不变 —— 手工覆盖照旧生效，只是不再有推导兜底；`only` 非空时**只有名单里的节点**参与
      // 推导，名单外的一律留根（但照样可以当别人的推导父）。
      const derive = normalizeDerive(tree === undefined ? undefined : tree.derive)
      const only = new Set(derive.only)

      const nodes = new Map()
      // 「未归类」置顶（与已确认原型 prototype/app.js:57 的 order:-1 一致）。
      const inbox = { id: INBOX_ID, type: 'inbox', title: TEXT.inbox, parentId: null, order: -1, depth: 0, inbox: true, workspaceId: undefined, sessions: [], flat: [] }
      nodes.set(inbox.id, inbox)

      const workspaces = (workspaceItems || []).map((workspace, index) => {
        const node = {
          id: WORKSPACE_PREFIX + workspace.workspaceId,
          type: 'workspace',
          workspaceId: workspace.workspaceId,
          title: workspace.title || basename(workspace.path) || TEXT.unnamed,
          // `path` 只用于 §7.1 的目录推导；`parentIsManual` 记录这次的父是手工改挂还是推导来的。
          path: typeof workspace.path === 'string' ? workspace.path : undefined,
          parentIsManual: false,
          parentId: null, order: index + 1, depth: 0,
          sessions: [], flat: [],
        }
        nodes.set(node.id, node)
        return node
      })

      const groupNodes = groups.map((group) => {
        const node = {
          id: group.id, type: 'group',
          title: group.title || TEXT.groupFallback,
          parentId: group.parentId, order: group.order, depth: 0,
          // §6 的手动 `color`（`normalizeGroups` 已过白名单）：下面 walk 里显式色**优先于**
          // 轮转，缺省才按根次序轮转。少了这一行，用户在界面上选的色就白选了。
          color: group.color,
          // §6 的 `workspaceId`（v6）：分组绑定的工作区。只有 id 落盘，路径每次从注册表现查，
          // 于是工作区改名/换目录后立刻跟上，不存第二份事实。
          workspaceId: group.workspaceId,
          sessions: [], flat: [],
        }
        nodes.set(node.id, node)
        return node
      })

      // 0) 分组绑定的工作区解析（v6）：把 `workspaceId` 解成 `boundPath`（给行尾提示与弹框标记用）。
      //    注册表里已经没有这个工作区时 `boundMissing = true` —— 分组仍然可用，只是
      //    + 会回落到「重新选择工作区」，不会因为一条失效绑定把分组卡死。
      for (const node of groupNodes) {
        const bound = node.workspaceId === undefined
          ? undefined
          : workspaces.find(candidate => candidate.workspaceId === node.workspaceId)
        node.boundPath = bound === undefined ? undefined : bound.path
        node.boundTitle = bound === undefined ? undefined : bound.title
        node.boundMissing = node.workspaceId !== undefined && bound === undefined
      }

      // 0.1) 收编（第三轮 · 2026-12-11 用户拍板「绑定即收编」）：分组绑定了某个**真实工作区**
      //      ⇒ 那条工作区行不再单独渲染，它的会话与新会话都归到这个分组行 —— 否则
      //      「新建分组 · 浏览文件夹…」会同时落下「工作区行 ＋ 分组行」两条同名空行
      //      （`client.js` 的 `browseForBinder` 先 `workspaces.create` 再建组，两条都是它的产物）。
      //      口径：① 一格工作区只被一个分组收编（`groups` 数组序先到先得，稳定可预期）；
      //      ② 分组自己长在这条工作区下面（会成环）时不收编；③ 绑定失效（`boundMissing`）不收编。
      //      收编只改**呈现**、不动落盘：解绑 / 删组 / 绑定失效 ⇒ 工作区行原样回来。
      const absorbed = new Map()
      for (const node of groupNodes) {
        if (node.workspaceId === undefined || node.boundMissing === true) continue
        const targetId = WORKSPACE_PREFIX + node.workspaceId
        const victim = nodes.get(targetId)
        if (victim === undefined || victim.type !== 'workspace' || absorbed.has(targetId)) continue
        if (ancestorChain(workspaces.concat(groupNodes), node.id).includes(targetId)) continue
        absorbed.set(targetId, node.id)
        victim.absorbedBy = node.id
      }
      /** 收编后的落点：指向被收编工作区的 id 改指收编它的分组，其它 id 原样返回。 */
      const redirect = (id) => {
        if (typeof id !== 'string') return id
        const into = absorbed.get(id)
        return into === undefined ? id : into
      }
      // 原本挂在那条工作区下面的节点（子分组、手工改挂的工作区）一起改挂到分组上，
      // 免得父行消失后它们被当成根节点甩到顶层。
      for (const node of groupNodes) {
        if (node.parentId !== null && node.parentId !== undefined) node.parentId = redirect(node.parentId)
      }

      // 0) §7.1 的显示父 = `wsOverride` ?? 目录推导 ?? 根，三层依次兜底：
      //    手工覆盖第一优先（`__root__` 哨兵 = 强制留根，免得被推导重新收编）；
      //    没有覆盖、或覆盖指向的节点已经没了（分组被删），都走目录推导
      //    （P2「IM 成员工作区自动挂到 IM 下」）；两者都没有才留根 —— 与 §6 placement
      //    「指向已消失的节点时回落」同一口径，绝不因为一条脏覆盖就把工作区永久钉在根上。
      //    `autoParentId` 存的是**推导结果本身**（不受手工覆盖影响）：chip 靠它区分
      //    「按目录自动挂载」／「手动改挂」／「已脱离目录」三种状态。
      for (const node of workspaces) {
        // `enabled:false` 或「`only` 非空且自己不在名单里」⇒ 这一步整体跳过：`autoParentId`
        // 保持 null，于是既没有推导出的父，也没有「按目录自动挂载 / 已脱离目录」两种 chip
        // （没有推导就没有可脱离的对象）。
        const eligible = derive.enabled === true && (only.size === 0 || only.has(node.id))
        const derived = eligible ? directoryParent(node, workspaces) : undefined
        // 推导出的父若正好是被收编的工作区 ⇒ 改指收编它的分组（否则父行不在树里，会被当根）。
        const autoParentId = derived === undefined ? null : redirect(derived.id)
        node.autoParentId = autoParentId
        const target = overrides[node.workspaceId]
        node.detached = target === ROOT_OVERRIDE
        let parentId = null
        let manual = false
        if (target !== undefined && target !== ROOT_OVERRIDE) {
          const parent = nodes.get(redirect(target))
          const usable = parent !== undefined && parent.id !== INBOX_ID && parent.id !== node.id
            && !ancestorChain(workspaces.concat(groupNodes), parent.id).includes(node.id)
          if (usable) { parentId = parent.id; manual = true }
        }
        // 覆盖没生效（或就是 `__root__`）时按推导兜底；`__root__` 是有意的「就放根上」。
        if (parentId === null && autoParentId !== null && node.detached !== true) parentId = autoParentId
        // 手工覆盖正好落在推导出的父上 = 位置没变，不算「手动改挂」，chip 不该换文案。
        if (parentId === autoParentId) manual = false
        node.parentId = parentId
        node.parentIsManual = manual
      }

      // 1) 工作区认领：决定平铺落点，同时是树视图的兜底落点。
      const home = new Map()
      ;(workspaceItems || []).forEach((workspace, index) => {
        const node = workspaces[index]
        for (const id of workspace.sessionIds || []) {
          const session = byId[id]
          if (session === undefined || archived.has(session.id) || home.has(session.id)) continue
          home.set(session.id, node.id)
          node.flat.push(session)
        }
      })
      // 1.5) cwd 兜底认领（§7.2 修订 2026-12-11）：程序化建的会话（如 taskline「执行」
      //      新建的 worker 会话，只传 `cwd`、不传 `workspaceId`）不会写进工作区注册表，
      //      原生侧把它们计入「未分组」。这里按**目录精确命中**把它们收回对应工作区，
      //      免得全堆在「未归类」。只做精确匹配、不做前缀匹配 —— 与 Host `attachSession`
      //      的校验口径一致（`cwd !== record.path` 即拒绝）；注册表的显式认领（第 1 步）优先。
      const workspaceByPath = new Map()
      for (const node of workspaces) {
        const key = normalizedPath(node.path)
        if (key.length > 0 && !workspaceByPath.has(key)) workspaceByPath.set(key, node)
      }
      // 2) 仍不属于任何工作区、且未归档的会话 → 「未归类」（幂等推导，非持久化）。
      for (const id of ids) {
        const session = byId[id]
        if (session === undefined || archived.has(session.id) || home.has(session.id)) continue
        const owner = workspaceByPath.get(normalizedPath(session.cwd))
        if (owner !== undefined) {
          home.set(session.id, owner.id)
          owner.flat.push(session)
          continue
        }
        home.set(session.id, INBOX_ID)
        inbox.flat.push(session)
      }
      // 3) 树视图落点：placement 优先；指向不存在的节点即回落到认领落点。
      //    同时记下「会话 → 它落在哪个节点」，供片 A 的当前路径展开用（不改落盘形状）。
      const sessionNode = new Map()
      for (const [sessionId, homeId] of home) {
        const session = byId[sessionId]
        const placement = placements[sessionId]
        // 落点写的是被收编的工作区时一并改指分组（落盘不动 —— 解绑即回原位）。
        const placed = placement === undefined ? undefined : nodes.get(redirect(placement.nodeId))
        const target = placed === undefined || placed.id === INBOX_ID ? nodes.get(redirect(homeId)) : placed
        target.sessions.push(session)
        sessionNode.set(session.id, target.id)
      }
      // 3.5) 「置顶」独立区块：置顶会话**只**出现在置顶区，不在树里重复出现
      //      （原型 `prototype/app.js:184-185` 同口径：`sessionsAt` 先滤掉 pinned，
      //      `renderTree` 顶部另起一块）。顺序取 `pinnedSessionIds` 自身次序 ——
      //      原生 `tree.ts:reconcileManualOrder` 也是按它把 pins 提到各自 section 最前，
      //      即这串数组就是 pin 的显示序，不是最近活动序。
      //      平铺视图**不受影响**（§7.3 忽略分组与归属，原型 `renderFlat` 也照常列出）。
      const pinnedSessions = []
      const pinnedWs = new Map()
      for (const sessionId of pinned) {
        const session = byId[sessionId]
        if (session === undefined || archived.has(session.id) || !home.has(session.id)) continue
        pinnedSessions.push(session)
        const owner = nodes.get(home.get(session.id))
        if (owner !== undefined && owner.type === 'workspace') {
          pinnedWs.set(session.id, { title: owner.title, path: owner.path })
        }
      }
      for (const node of nodes.values()) {
        node.flat = orderSessions(node.flat, pinned, query)
        // 第九轮（用户 2026-12-15 拍板）：置顶会话**也要在树里保留一行** —— 原口径
        // 「置顶只出现在置顶区」被当作 bug 修掉，与「正在运行 / 近期会话」两块的
        // D17/D28「原位置照样保留」拉齐。`orderSessions` 仍把置顶那条提到本节点最前
        // （原生「pinned rows lead their section」），故节点内的先后序不变。
        node.sessions = orderSessions(node.sessions, pinned, query)
      }

      // 3.6) 第七轮「正在运行」映射区（DESIGN §7.13 / D15–D24）：**纯映射、零落盘** ——
      //      只另算一份跨工作区聚合视图，不动 `home` / `sessionNode` / `placements`，
      //      也不写 `pinnedSessionIds`；原节点照样保留那一行（D17），跑完 / 答完即自然离区（D22）。
      const runningSessions = []
      const runningChips = new Map()
      const runningWaiting = new Set()
      for (const sessionId of ids) {
        const session = byId[sessionId]
        if (session === undefined || archived.has(session.id) || !home.has(session.id)) continue
        if (!isRunningNow(session, list, statuses)) continue
        runningSessions.push(session)
        const trail = nodeTrail(nodes, sessionNode.get(session.id))
        runningChips.set(session.id, { title: trail, path: trail })
        if (isAwaitingAnswer(session, statuses)) runningWaiting.add(session.id)
      }
      // 块内排序（D19）：完全按 `updatedAt` 倒序；置顶序是手工信号，不掺进这里。
      runningSessions.sort((left, right) => sessionUpdatedAt(right) - sessionUpdatedAt(left))

      // 3.7) 第八轮「近期会话」块（DESIGN §7.14 / D25–D31）：同样是**纯映射、零落盘** ——
      //      不动 `home` / `sessionNode` / `placements`，原位置照样保留那一行（D28）。
      //      资格②③④（不在运行区 ‖ 非 blank ‖ 非归档）在这里判；①（滚动 24h 窗口）与
      //      「最多 5 条」在渲染层按 `ui.now` 现算 —— 于是任何一次重渲都会重新判定到期（D29）。
      //      **不排除置顶**（D27 的刻意例外）：置顶会话在近期块与置顶块各出现一次。
      const recentSessions = []
      const recentChips = new Map()
      for (const sessionId of ids) {
        const session = byId[sessionId]
        if (session === undefined || archived.has(session.id) || !home.has(session.id)) continue
        if (session.blank === true) continue
        if (isRunningNow(session, list, statuses)) continue
        recentSessions.push(session)
        const trail = nodeTrail(nodes, sessionNode.get(session.id))
        recentChips.set(session.id, { title: trail, path: trail })
      }
      // 块内排序：与运行区同口径，按 `updatedAt` 倒序（D19 / D26 同一事实源）。
      recentSessions.sort((left, right) => sessionUpdatedAt(right) - sessionUpdatedAt(left))

      // 4) 平铺成 depth 列表：先「未归类」，再根节点，同级按 order；父缺失或成环即当根。
      //    被收编的工作区行**不进树**（它的会话已归到分组上）；平铺视图照旧用 `model.workspaces`。
      const renderable = workspaces.concat(groupNodes).filter(node => node.absorbedBy === undefined)
      const children = new Map()
      const roots = []
      for (const node of renderable) {
        const parent = node.parentId === null ? undefined : nodes.get(node.parentId)
        if (node.parentId === INBOX_ID || parent === undefined || parent === node) {
          node.parentId = null
          roots.push(node)
          continue
        }
        const bucket = children.get(node.parentId)
        if (bucket === undefined) children.set(node.parentId, [node])
        else bucket.push(node)
      }
      const ordered = []
      const seen = new Set()
      // 色标随根祖先下传：根节点之间按出现次序在 5 个色相里轮转（原型 `app.js:207-218`
      // `rootColorOf` 同口径），显式 `color`（§6 字段）优先；「未归类」是收件箱，中性无色。
      const walk = (node, depth, hue) => {
        if (seen.has(node.id) || depth > MAX_DEPTH) return
        seen.add(node.id)
        node.depth = depth
        node.accent = hue
        ordered.push(node)
        for (const child of (children.get(node.id) || []).slice().sort(compareNodes)) walk(child, depth + 1, hue)
      }
      walk(inbox, 0, undefined)
      roots.slice().sort(compareNodes).forEach((node, index) => {
        const explicit = typeof node.color === 'string' && COLORS.includes(node.color) ? node.color : COLORS[index % COLORS.length]
        walk(node, 0, 'var(--dnt-' + explicit + ')')
      })
      // 环里的节点上面到不了，兜底按根收尾 —— 绝不漏渲染一个会话。
      for (const node of renderable) if (!seen.has(node.id)) walk(node, 0, 'var(--dnt-' + COLORS[0] + ')')

      // 当前会话的祖先链（根 → 它所在节点），片 A 的「当前路径默认展开」就吃这条链；
      // 没有当前会话（或它已归档/不在列表）时是空数组 —— 此时什么都不强制展开。
      const currentChain = []
      let chainCursor = currentSessionId === undefined ? undefined : sessionNode.get(currentSessionId)
      while (chainCursor !== undefined && chainCursor !== null && currentChain.length <= MAX_DEPTH) {
        const node = nodes.get(chainCursor)
        if (node === undefined || currentChain.includes(node.id)) break
        currentChain.unshift(node.id)
        chainCursor = node.parentId
      }

      // `sessionNode`（第九轮 §7.15）：会话 → 它在树里的落点节点 id。顶部三块的副本行
      // 点一下要能回到原位置，故把它一并交出去（纯内存、形状不变；置顶会话也在表里）。
      return { inbox, workspaces, nodes: ordered, groups: groupNodes, pinnedSessions, pinnedWs, runningSessions, runningChips, runningWaiting, recentSessions, recentChips, currentChain, sessionNode }
    }

    /** `{n}` interpolation for the two mirrored native labels. */
    function format(template, n) {
      return template.split('{n}').join(String(n))
    }

    /** `{name}` interpolation（删除分组提示要带分组名；与 `format` 的 `{n}` 不是一个占位符）。 */
    function named(template, name) {
      return template.split('{name}').join(String(name))
    }

    /**
     * 「最近」= 按 `updatedAt` 倒序，同刻用 id 升序定序 —— 与原生
     * `tree.ts:orderByRecency` 逐行同义（原生默认 `orderBy: 'updated'`）。
     * 缺 `updatedAt` 的条目排最后，保持传入相对顺序。
     */
    function orderByRecency(sessions) {
      return sessions
        .map((session, index) => ({
          session,
          index,
          rank: typeof session.updatedAt === 'number' ? session.updatedAt : Number.NEGATIVE_INFINITY,
        }))
        .sort((a, b) => {
          if (a.rank !== b.rank) return b.rank - a.rank
          if (a.rank === Number.NEGATIVE_INFINITY) return a.index - b.index
          return a.session.id < b.session.id ? -1 : 1
        })
        .map(entry => entry.session)
    }

    /**
     * 一个节点里会话的最终顺序（两个口径，由强到弱）：
     * ① 置顶的提到本节点最前（原生「pinned rows lead their section」）；
     * ② **完全按时间**（用户 2026-12-12 拍板，取代 2026-12-09 的「混合口径」）：
     *    `updatedAt` 倒序 —— 时间越近越靠前，于**新建的会话天然落在本节点第 1 位**；
     * ③ 搜索时只留命中项（§7.4）。
     * `placement.order` 自本轮起**不再参与排序**（记录里只当兼容键），因此「拖会话」
     * 只剩「归组」语义；平铺视图照旧是纯最近活动序（§7.3 忽略分组与归属）。
     */
    function orderSessions(sessions, pinned, query) {
      const byRecency = orderByRecency(sessions)
      const hit = query.length === 0
        ? byRecency
        : byRecency.filter(session => sessionTitle(session).toLowerCase().includes(query))
      const recency = new Map(byRecency.map((session, index) => [session.id, index]))
      const keyed = hit.map(session => ({ session, pinned: pinned.has(session.id) ? 0 : 1 }))
      keyed.sort((a, b) => (a.pinned - b.pinned)
        || (recency.get(a.session.id) - recency.get(b.session.id))
        || (a.session.id < b.session.id ? -1 : 1))
      return keyed.map(entry => entry.session)
    }

    /** 原生 `watermarkRows`：blank 行永远可见，其余最多 `watermark` 条。 */
    function watermarkRows(sessions, watermark) {
      let count = 0
      const rows = sessions.filter((session) => {
        if (session.blank === true) return true
        count += 1
        return count <= watermark
      })
      return { rows, hiddenCount: sessions.length - rows.length }
    }

    /**
     * 原生 `runningChildCount`：该会话子代理目录里仍在跑的直接子项数。
     * 目录在 `SessionListState.projectionsBySession[id].values.subagentCatalog`，
     * 我们的 `useSessions(s => s)` 拿的是整份快照，故可直接算。
     */
    function runningChildCount(list, id, statuses) {
      const catalog = list?.projectionsBySession?.[id]?.values?.subagentCatalog
      if (!Array.isArray(catalog)) return 0
      let count = 0
      for (const child of catalog) {
        const status = statusesOf(statuses, child.id)
        const running = status?.running ?? list?.byId?.[child.id]?.running
        if (running === true) count += 1
      }
      return count
    }

    /** 一次会话状态查询；`useSessionStatus` 快照是 Map 形状，缺省按 undefined 处理。 */
    function statusesOf(statuses, id) {
      return statuses !== undefined && statuses !== null && typeof statuses.get === 'function'
        ? statuses.get(id)
        : undefined
    }

    /**
     * 原生 `sessionNode` 的关注态：正在跑 / 有子代理在跑 / 等用户答复 / 有未读完成 / 当前会话。
     * `useSessionStatus` 比 summary 更新，有值时以它为准（原生同一写法 `status?.running ?? s.running`）。
     */
    function attentionOf(session, list, statuses, currentId) {
      if (session.id === currentId) return true
      const status = statusesOf(statuses, session.id)
      const running = status?.running ?? session.running === true
      const completed = status?.completionUnread ?? session.completed === true
      return running === true
        || completed === true
        || (status !== undefined && status.pendingInteraction !== undefined)
        || runningChildCount(list, session.id, statuses) > 0
    }

    /**
     * 第七轮「正在运行」的三条判据合一（D15）：本体在跑 ‖ **直接**子代理在跑 ‖ 等用户答复。
     * 取数与 `attentionOf` 同源 —— `useSessionStatus` 快照优先、摘要位兜底
     * （原生 `status?.running ?? s.running`，`tree.ts:403`）。**只读**，不写任何原生属性。
     */
    function isRunningNow(session, list, statuses) {
      const status = statusesOf(statuses, session.id)
      const running = status?.running ?? session.running === true
      return running === true
        || (status !== undefined && status.pendingInteraction !== undefined)
        || runningChildCount(list, session.id, statuses) > 0
    }

    /** 第七轮：这一条是不是「等用户答复 / 等审批」（原生 `pendingInteraction`，D21 的标记来源）。 */
    function isAwaitingAnswer(session, statuses) {
      const status = statusesOf(statuses, session.id)
      return status !== undefined && status.pendingInteraction !== undefined
    }

    /**
     * 第七轮：一个节点在树里的**完整层级路径**（`IM › 张三 · 项目A › 子项B`，D20）。
     * 由节点自身向父链上溯，最深 `MAX_DEPTH` 层；成环或父已消失即停手（不在这里挂死）。
     */
    function nodeTrail(nodes, nodeId) {
      const trail = []
      const seen = new Set()
      let cursor = nodeId
      while (typeof cursor === 'string' && !seen.has(cursor) && trail.length <= MAX_DEPTH) {
        seen.add(cursor)
        const node = nodes.get(cursor)
        if (node === undefined) break
        trail.unshift(node.title)
        cursor = node.parentId
      }
      return trail.join(' › ')
    }

    /** 第七轮：会话更新时间（缺省 0）；只用于运行区块内的排序（D19）。 */
    function sessionUpdatedAt(session) {
      return typeof session.updatedAt === 'number' ? session.updatedAt : 0
    }

    /**
     * 第八轮：「近期会话」的①号资格 —— 会话是否落在**滚动 24 小时**窗口内（D26）。
     * `now` 由调用方（渲染层的 `ui.now`）传入，故每次重渲都按当时的时间现算：
     * 插件**不引入任何定时器**（D29；代价是界面长时间空闲且无会话活动时，超窗条目会滞留到下次重渲）。
     */
    function withinRecentWindow(session, now) {
      return now - sessionUpdatedAt(session) < RECENT_WINDOW_MS
    }

    /**
     * 原生 `requiredWatermark`：把水位抬到最后一个关注态会话所在位置。
     * 第六轮起上限收到 `WATERMARK_AUTO_MAX`（= 基线 5）：关注态仍会参与计算，但
     * 绝不会把某个节点的可见条数抬到基线之上（用户要的是「打开就是 5 条」）。
     */
    function requiredWatermark(sessions, currentId, list, statuses) {
      let index = 0
      let required = 0
      for (const session of sessions) {
        if (session.blank === true) continue
        index += 1
        if (index <= WATERMARK_AUTO_MAX && attentionOf(session, list, statuses, currentId)) required = index
      }
      return required
    }

    /**
     * 一个节点最终可见的非空会话条数：基线 5、关注态抬升、用户已展开的水位取最大。
     * `rows` 是该视图真正渲染的那批会话（树视图 = `node.sessions`，平铺 = `node.flat`），
     * 水位必须对着同一批数据算，否则两视图的水位会对不上。
     */
    function nodeWatermark(node, rows, marks, currentId, list, statuses) {
      const raised = Math.max(WATERMARK_BASE, requiredWatermark(rows, currentId, list, statuses))
      const revealed = marks[node.id]
      return revealed === undefined ? raised : Math.max(raised, revealed)
    }

    /** The Session the main panel currently shows, for the current-row emphasis. */
    function findCurrentSession(list) {
      const { byId, ids } = sessionIndex(list)
      for (const id of ids) {
        const session = byId[id]
        if (session && session.retainedBy && (session.retainedBy.mainView || 0) > 0) return id
      }
      return undefined
    }

    /**
     * One Session row. `ui` carries the seat's injected actions plus the live
     * interaction state (current Session, drag source). `renderSlot` is the
     * framework's child-seat renderer, present only when our entry declared those
     * children (see CHILDREN in `apply`) — absent it quietly renders no seats.
     * The row is a div with button semantics (not a <button>): it sits inside its
     * node's drop zone and the child seats carry their own buttons.
     */
    /**
     * One Session row. `opts.noDrag` renders it without any drag wiring and
     * `opts.chip` appends the owning Workspace chip — both are only used by the
     * 「置顶」 block, where the row is a cross-Workspace leaf with no tree place
     * to drop into (prototype `sessionRow(s, 0, m, { showWsChip: true })`).
     */
    function SessionRow(session, level, ui, opts) {
      const running = session.running === true
      const done = session.completed === true
      const title = sessionTitle(session)
      const isPinned = ui.pinned !== undefined && ui.pinned.has(session.id)
      const options = opts === undefined ? {} : opts
      // 行内改名：原生「双击会话标题改名」随 WC 一起下线（它走 `sessions.retain().session.rename()`
      // 的对话层），这里自搭一个行内输入框 —— 与节点改名同一套交互（Enter 提交 / Esc 取消 / 失焦提交）。
      const editing = ui.sessionEdit !== null && ui.sessionEdit !== undefined && ui.sessionEdit.sessionId === session.id
      // 置顶行不可拖：置顶是全局序、placement 是树内序。原型那行虽然 draggable，
      // 但 `sessionsAt` 已把 pinned 滤出树，拖进去也看不出任何变化（死交互）；
      // 这里干脆不给拖 —— 要挪位置先取消置顶。
      const drag = options.noDrag === true ? {} : {
        // §7.5：会话是唯一可拖的叶子；拖到哪个节点由该节点块的事件处理决定。
        draggable: true,
        onDragStart: (event) => {
          if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
            event.dataTransfer.setData('text/plain', session.id)
            event.dataTransfer.effectAllowed = 'move'
          }
          ui.beginDrag(session.id)
        },
        onDragEnd: () => { ui.endDrag() },
        // 第五轮：排序完全按时间 ⇒ 行级「插到本行前/后」没有意义，已删除。行内不再拦事件，
        // 于是**拖到节点块里的任意一行都会冒泡到外层**，落成「归入该节点」（dropProps 那条）。
      }
      /**
       * 第九轮（§7.15）：顶部三块（正在运行 / 近期会话 / 置顶）里的行是**跨工作区副本**，
       * 点它要顺手把树里的「焦点」带回该会话在所属节点里的原位置。滚动 ref **只**挂在
       * 节点内的那一行（`options.zone === undefined`），否则会滚到顶部副本自己身上。
       */
      const locating = options.zone === undefined && ui.locateId !== undefined && ui.locateId === session.id
      const rowProps = { sessionId: session.id, displayTitle: title }
      const seat = (key) => (ui.renderSlot === undefined ? null : ui.renderSlot(key, rowProps))
      return h('div', {
        key: session.id,
        role: 'button',
        tabIndex: 0,
        ...drag,
        'data-dnt-session': session.id,
        ...(locating ? { ref: (element) => { if (ui.captureLocated !== undefined) ui.captureLocated(session.id, element) } } : {}),
        className: 'dnt-row'
          + (session.id === ui.currentId ? ' is-current' : '')
          + (session.id === ui.dragging ? ' is-dragging' : ''),
        title,
        onClick: () => {
          // 副本行：先定位（展开祖先链 ＋ 抬水位 ＋ 滚动），再走既有 open 链路（同一条，不新增生命周期动作）。
          if (options.zone !== undefined && ui.locate !== undefined) ui.locate(session.id)
          ui.open(session.id)
        },
        onKeyDown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            if (options.zone !== undefined && ui.locate !== undefined) ui.locate(session.id)
            ui.open(session.id)
          }
        },
      },
        ...spacers(level),
        // 原型的叶子占位（`chev leaf`）：会话行不折叠，但保留这一格让各层标题对齐。
        h('span', { key: 'chev', className: 'dnt-chev leaf', 'aria-hidden': true }),
        h('span', { key: 'ico', className: 'dnt-ico', 'aria-hidden': true }, ICON.chat()),
        h('span', { key: 'dot', className: 'dnt-dot' + (running ? ' is-running' : done ? ' is-done' : '') }),
        seat('sidebar.session.row.leading'),
        editing
          ? h('input', {
            key: 'title', className: 'dnt-rename dnt-session-rename', value: ui.sessionEdit.draft,
            'aria-label': TEXT.renameSession, autoFocus: true, spellCheck: false,
            // 行本身是 div[role=button]，输入框里的点击/双击都不该冒泡去开会话。
            onClick: (event) => { if (typeof event.stopPropagation === 'function') event.stopPropagation() },
            onDoubleClick: (event) => { if (typeof event.stopPropagation === 'function') event.stopPropagation() },
            onChange: (event) => { ui.setSessionDraft(event.target.value) },
            onKeyDown: (event) => {
              if (event.key === 'Enter') { event.preventDefault(); ui.commitSessionRename() }
              else if (event.key === 'Escape') { event.preventDefault(); ui.cancelSessionRename() }
            },
            onBlur: () => { ui.commitSessionRename() },
          })
          : h('span', {
            key: 'title', className: 'dnt-title',
            // 双击标题即改名（与原生 WC 的标题双击同口径）。
            onDoubleClick: (event) => {
              if (typeof event.stopPropagation === 'function') event.stopPropagation()
              ui.beginSessionRename(session)
            },
          }, title),
        // 置顶行的归属 chip（原型 `sessionRow` 的 `opts.showWsChip`）：跨工作区汇总时
        // 得能看出这条会话原本属于哪个工作区。
        // 归属 chip：置顶行是「哪个工作区」，运行行是**完整层级路径**（D20，长名由 CSS 截断、
        // hover 出全名）；等答复的运行行行尾再挂一个原生词标记（D21）。
        options.chip === undefined || options.chip === null
          ? null
          : h('span', {
            key: 'ws',
            className: 'dnt-chip' + (options.pathChip === true ? ' is-path' : ''),
            title: options.chip.path,
          }, options.chip.title),
        options.waiting === true
          ? h('span', { key: 'wait', className: 'dnt-chip is-wait', title: TEXT.waitingAnswer }, TEXT.waitingAnswer)
          : null,
        // 原型的时间列与置顶星：时间取自会话 summary 的 `updatedAt`（原生 `Rows.tsx:743` 同源），
        // 置顶取自工作区快照的 `pinnedSessionIds`（原生 `tree.ts:60` 同源）。
        session.blank === true ? null : h('span', { key: 'time', className: 'dnt-time' }, relativeTime(session.updatedAt, ui.now)),
        h('span', { key: 'actions', className: 'dnt-row-actions' },
          seat('sidebar.workspaces.session.row.action'),
          seat('sidebar.session.row.trailing'),
          // 原生这三个按钮（置顶 / 归档 / 三点菜单）随接管一并下线，这里手搭。
          // 置顶那颗在已置顶时常显 —— 原生同口径（`PinSession.tsx:24`
          // "also visible without hover when pinned"），所以不再另放一颗静态星。
          actionButton(isPinned ? 'unpin' : 'pin', isPinned ? '★' : ICON.pin(), isPinned ? TEXT.unpin : TEXT.pin,
            () => { if (isPinned) ui.unpin(session.id); else ui.pin(session.id) },
            isPinned ? 'is-pinned' : undefined),
          actionButton('archive', ICON.archive(), TEXT.archive, () => { ui.archive(session.id) }),
          actionButton('menu', '⋯', TEXT.menu, (event) => { ui.openMenu(session.id, event) }),
        ),
      )
    }

    /**
     * P1-b 第一项：原生 `sessions.expand` 那一行 —— 把该节点其余会话再放出
     * `WATERMARK_STEP` 条（剩余不足 5 条时一次放完，与原生同规则）。
     * 传入的是**当前生效水位**而不是已存水位，否则关注态自动抬升会让加 5 条失效。
     */
    function MoreRow(nodeId, watermark, hiddenCount, reveal, level) {
      return h('button', {
        key: nodeId + ':more',
        type: 'button',
        className: 'dnt-more',
        onClick: () => { reveal(nodeId, watermark, hiddenCount) },
      },
        ...spacers(level),
        h('span', { key: 'text', className: 'dnt-more-text' }, format(TEXT.expandMore, hiddenCount)),
      )
    }

    /** 节点行里的一个图标动作（接管后原生行内按钮不再渲染，故由本插件自带）。 */
    function actionButton(key, glyph, label, onClick, extraClass) {
      return h('button', {
        key,
        type: 'button',
        className: 'dnt-node-act' + (extraClass === undefined ? '' : ' ' + extraClass),
        title: label, 'aria-label': label,
        onClick: (event) => {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          onClick(event)
        },
      }, glyph)
    }

    /**
     * 第十一轮修（2026-12-15 真机回归）：DSH 的 Host Remote 是**一个命名空间一个独立服务** ——
     * 服务键就是 `remote.desktopFiles`（`@deepseek-ai/dsh-api-gateway/client` 的
     * `remoteServiceKey()` 拼出来），基座 `remote` 服务上**不挂**命名空间属性（该包源码写明
     * "install traced `remote.<namespace>` services; no JavaScript Proxy"）。官方客户端插件
     * （`dsh-client-ui-open-in-app`、`dsh-client-ui-file-actions`）一律靠
     * `inject: [..., 'remote', 'remote.desktopFiles']` 取面。第十轮写的
     * `ctx.get('remote').desktopFiles` 在真机**恒为 undefined** ⇒ 每次都误报
     * 「当前环境不支持打开文件夹」（即便宿主是 DSH Desktop，`canOpen` 为 true）。
     *
     * 取面认两条路径（宁可多认一种形状，也不要再出一条假的不支持）：先读命名空间服务
     * `get('remote.desktopFiles')`，再回落读基座属性 `remote.desktopFiles`。面本身可能缺
     * `open`，一并挡掉，行内只认一个「有 open 的面」；读服务抛错（不在作用域）也算降级态。
     */
    function namespaceFace(source) {
      const usable = (face) => (face !== null && face !== undefined && typeof face.open === 'function'
        ? face
        : undefined)
      const read = (probe) => {
        try { return usable(probe()) } catch (error) {
          console.warn(TEXT.openFolderFailedLog, error)
          return undefined
        }
      }
      const direct = read(() => (typeof source.get === 'function' ? source.get('remote.desktopFiles') : undefined))
      if (direct !== undefined) return direct
      const base = read(() => source.remote)
      return usable(base === undefined ? undefined : base.desktopFiles)
    }

    /**
     * 第十一轮修：apply 期建一个「面持有器」。`resolve()` 每次点击**现读**（命名空间可能在
     * 插件激活之后才挂上，第十轮「apply 时取一次」的时序太脆），现读拿不到时用
     * `ctx.inject(['remote.desktopFiles'])` 的回填值兜底（官方范式，服务出现即回调重跑）。
     * 两条都拿不到 ⇒ 📂 点了如实提示「不支持」，整棵树照常可用。
     */
    function desktopFilesFace(ctx) {
      const holder = { face: undefined }
      if (ctx !== null && ctx !== undefined && typeof ctx.inject === 'function') {
        try {
          ctx.inject(['remote.desktopFiles'], (child) => { holder.face = namespaceFace(child) })
        } catch (error) {
          console.warn(TEXT.openFolderFailedLog, error)
        }
      }
      // 现读优先会每次点击都试一次 `get`（在作用域外会抛、打告警），故先用 `inject` 的回填面；
      // 只有在没注入通道（无 `ctx.inject`）或回填为空时才现读。
      return { resolve: () => holder.face ?? namespaceFace(ctx) }
    }

    /**
     * 第十轮：一次「打开文件夹」请求的执行体。回执只有两档 ——
     * `{ok:true}` / `{ok:false, reason:'unsupported' | 'failed'}`，由行内 toast 分文案。
     * `desktopFiles.open` 是 Host 侧 `@Remote`，客户端拿到的是 **RemoteResult 信封**：
     * 成功 `{ok:true, value:{opened:true}}`，失败 `{ok:false, error}`（见
     * `dsh-client-ui-open-in-app/src/client/open-path.ts`：`ok = (await this.remote.desktopFiles.open(request)).ok`）。
     * 第十轮直接读 `value.opened` ⇒ 信封上读不到 ⇒ 即便真打开成功也误报失败；故信封与
     * 旧式直值**两代形状都认**。抛错（无桌面映射 / 被取消 / opener 失败）一律 `failed`，
     * 绝不把异常冒进渲染，也绝不假装成功。
     */
    async function requestOpenFolder(face, path) {
      if (face === undefined) return { ok: false, reason: 'unsupported' }
      try {
        const answer = await face.open({ path })
        if (answer !== null && answer !== undefined && typeof answer === 'object') {
          if (answer.ok === true) return { ok: true }
          if (answer.ok === false) return { ok: false, reason: 'failed' }
          if (answer.opened === true) return { ok: true }
        }
        return { ok: false, reason: 'failed' }
      } catch (error) {
        console.warn(TEXT.openFolderFailedLog, error)
        return { ok: false, reason: 'failed' }
      }
    }

    /**
     * §6 手动选色的取色板：5 个色相圆点 ＋「恢复自动配色」。挂在节点行内部（绝对定位），
     * 仍是 `.dnt-node-row` 的孩子，故 `nodeList` / `groupRows` / `byClass` 的既有口径不变
     * —— 取色板自己用 `.dnt-colors` / `.dnt-color` 两个类，不会混进会话行或动作按钮。
     */
    function ColorPicker(node, ui) {
      const swatch = (color) => h('button', {
        key: color,
        type: 'button',
        className: 'dnt-color' + (node.color === color ? ' is-on' : ''),
        'aria-label': color, title: color, 'data-color': color,
        style: { '--dnt-hue': 'var(--dnt-' + color + ')' },
        onClick: (event) => {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          ui.setGroupColor(node.id, color)
        },
      })
      return h('div', {
        key: node.id + ':colors',
        className: 'dnt-colors', role: 'group', 'aria-label': TEXT.color,
      },
        ...COLORS.map(swatch),
        h('button', {
          key: 'clear',
          type: 'button',
          className: 'dnt-color is-clear',
          'aria-label': TEXT.colorClear, title: TEXT.colorClear, 'data-color': 'clear',
          onClick: (event) => {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            ui.setGroupColor(node.id, undefined)
          },
        }, '×'),
      )
    }

    /**
     * 删除分组的**两步确认**条：点 🗑 只进确认态，这一条出现；点「确认删除」才真删，
     * 点「取消」原样退出。删除后另有一次「撤销」机会（Toast 上的按钮）。
     * 用 `aria-label` 而不是 glyph 区分，免得和节点头的 ＋/✎/🎨/🗑 撞 `actionOf` 口径。
     */
    function confirmBar(node, ui) {
      const button = (key, className, label, onClick) => h('button', {
        key, type: 'button', className,
        title: label, 'aria-label': label,
        onClick: (event) => {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          onClick()
        },
      }, label)
      return h('div', {
        key: node.id + ':confirm', className: 'dnt-confirm',
        role: 'group', 'aria-label': TEXT.removeGroup,
      },
        h('span', { key: 'text', className: 'dnt-confirm-text' }, named(TEXT.confirmRemove, node.title)),
        button('yes', 'dnt-confirm-yes', TEXT.removeYes, () => { ui.removeGroup(node.id) }),
        button('no', 'dnt-confirm-no', TEXT.removeNo, () => { ui.cancelRemove() }),
      )
    }

    /**
     * 节点头 ＋ 行内动作，口径与已确认原型一致：
     * 工作区 = 新建会话 ＋ 新建子分组 ＋ 重命名（走 `ctx.workspaces.rename`，真改注册表）；
     * 分组 = 新建子分组 ＋ 重命名 ＋ 选色 ＋ 删除（删除后其中会话回其工作区/「未归类」）；
     * 「未归类」= 只给「新建分组」（它本身是固定节点，不可改名、不可删除，DESIGN §7.2）。
     */
    function NodeRow(node, ui, opts) {
      const flat = opts !== undefined && opts.flat === true
      const sessions = opts !== undefined && opts.sessions !== undefined ? opts.sessions : node.sessions
      const isCollapsed = flat !== true && ui.collapsed[node.id] === true
      // 片 A：折叠行的一条「最近会话」预告（展开态不用，会话行本身就在下面）。
      const peek = isCollapsed && sessions.length > 0 ? sessions[0] : undefined
      const editing = flat !== true && ui.editing !== null && ui.editing !== undefined && ui.editing.nodeId === node.id
      const toggle = () => { if (flat !== true) ui.toggle(node.id) }
      /**
       * 第十轮（§7.16）：只有**真落在某个目录上**的行才给 📂。
       * 工作区行取注册表路径（`node.path`）；分组行取它绑定的工作区路径（`node.boundPath`）——
       * 绑定失效（`boundMissing`）时不给，免得指到一个已删目录；平铺视图没有节点行，也不给。
       * 「未归类」（inbox）这类没有实体目录的行自然没有这一颗。
       */
      const folderPath = flat === true
        ? undefined
        : node.type === 'workspace'
          ? (typeof node.path === 'string' && node.path.length > 0 ? node.path : undefined)
          : node.type === 'group' && node.boundMissing !== true && typeof node.boundPath === 'string' && node.boundPath.length > 0
            ? node.boundPath
            : undefined
      const icon = node.type === 'workspace' ? ICON.ws() : node.type === 'group' ? ICON.group() : ICON.inbox()
      /**
       * §7.1 的状态 chip（只给工作区节点）。按钮 = 点一下回到目录推导
       * （`wsOverride` 清掉，没有目录父就留在根）；`span` = 纯说明，没有可点的东西。
       * 三种状态：手动改挂（覆盖到别处）／已脱离目录（`__root__` 强制留根）／按目录自动挂载。
       */
      const restoreChip = (label) => h('button', {
        key: 'chip', type: 'button', className: 'dnt-chip is-manual',
        title: TEXT.restoreAuto, 'aria-label': TEXT.restoreAuto,
        onClick: (event) => {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          ui.restoreAuto(node)
        },
      }, label)
      const chip = flat === true || node.type !== 'workspace'
        ? null
        : node.parentIsManual === true
          ? restoreChip(TEXT.manualChip)
          : node.detached === true && node.autoParentId !== null && node.autoParentId !== undefined
            ? restoreChip(TEXT.detachedChip)
            : node.autoParentId !== null && node.autoParentId !== undefined && node.parentId === node.autoParentId
              ? h('span', { key: 'chip', className: 'dnt-chip' }, TEXT.autoChip)
              : null
      const head = h('div', {
        key: node.id + ':head',
        className: 'dnt-nodehead' + (ui.draggingNode === node.id ? ' is-dragging' : ''),
        role: 'button',
        'aria-expanded': flat === true ? undefined : !isCollapsed,
        title: (flat === true ? '' : TEXT.collapse + ' ') + node.title,
        onClick: toggle,
        // §7.5 后半：节点本身也可拖（组 → 组；工作区 → 组/工作区，写 `wsOverride`）。
        draggable: flat !== true,
        onDragStart: (event) => {
          if (flat === true) return
          if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
            event.dataTransfer.setData('text/plain', node.id)
            event.dataTransfer.effectAllowed = 'move'
          }
          ui.beginNodeDrag(node.id)
        },
        onDragEnd: () => { ui.endDrag() },
        onKeyDown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            toggle()
          }
        },
      },
        ...spacers(flat === true ? 0 : node.depth),
        // 原型的旋转箭头（`chev open`）：展开时转 90°；平铺视图无折叠语义，用叶子占位。
        flat === true
          ? h('span', { key: 'chev', className: 'dnt-chev leaf', 'aria-hidden': true })
          : h('span', { key: 'chev', className: 'dnt-chev' + (isCollapsed ? '' : ' open'), 'aria-hidden': true }, ICON.chev()),
        // 色标：图标与圆点都取本节点的色（沿用根祖先的色相）；「未归类」中性无色。
        h('span', {
          key: 'ico',
          className: 'dnt-ico' + (node.type === 'workspace' ? ' ws' : node.type === 'group' ? ' group' : ''),
          style: node.accent === undefined ? undefined : { color: node.accent },
          'aria-hidden': true,
        }, icon),
        // 原型里「未归类」不带色标（它是收件箱，不是有色分组），其余节点都给一个。
        node.type === 'group' || node.type === 'workspace'
          ? h('span', { key: 'dot', className: 'dnt-dot is-accent', style: { '--dnt-hue': node.accent }, 'aria-hidden': true })
          : null,
        editing
          ? h('input', {
            key: 'rename', className: 'dnt-rename', value: ui.editing.draft, 'aria-label': TEXT.rename,
            autoFocus: true, spellCheck: false,
            onClick: (event) => { if (typeof event.stopPropagation === 'function') event.stopPropagation() },
            onChange: (event) => { ui.setDraft(event.target.value) },
            onKeyDown: (event) => {
              if (event.key === 'Enter') { event.preventDefault(); ui.commitRename() }
              else if (event.key === 'Escape') { event.preventDefault(); ui.cancelRename() }
            },
            onBlur: () => { ui.commitRename() },
          })
          // 双击标题即改名（与原型的 dblclick 口径一致）。
          : h('span', { key: 'title', className: 'dnt-nodehead-title', onDoubleClick: () => { if (flat !== true) ui.beginRename(node) } }, node.title),
        h('span', { key: 'count', className: 'dnt-count' }, String(sessions.length)),
        // 片 A：折叠态时给一条「最近 …」预告 —— 首屏全是折叠行时，至少能读出一行内容。
        // 取 `sessions[0]`：树视图这批会话已按 recency 倒序（`orderSessions`），
        // 平铺视图同理；没有会话就不加这一行。时间口径复用会话行的 `relativeTime`。
        peek === undefined
          ? null
          : h('span', {
            key: 'peek', className: 'dnt-peek',
            title: TEXT.peek + ' ' + sessionTitle(peek) + ' · ' + relativeTime(peek.updatedAt, ui.now),
          }, TEXT.peek + ' ' + sessionTitle(peek) + ' · ' + relativeTime(peek.updatedAt, ui.now)),
        chip,
      )
      const actions = []
      // 平铺视图没有分组语义，故只保留调用方传来的入口（「新建会话」），与原实现一致。
      if (flat !== true) {
        if (node.type === 'workspace') {
          actions.push(actionButton('add-session', '+', TEXT.newSession, () => { ui.startSession(node.workspaceId) }))
          // §7.1「仅此分支」（v5）：命中 `only` 时**常亮**（`is-on`）；未命中/名单为空时
          // 只在 hover 出现，点一下就把这一支单独收进名单。全局开关关着时仍可点（名单照记），
          // 文案会提示「打开全局后才生效」—— 免得用户点了没看见动静以为坏了。
          const inOnly = ui.derive.only.includes(node.id)
          const deriveLabel = ui.derive.enabled !== true
            ? TEXT.deriveBranchIdle
            : (inOnly ? TEXT.deriveBranchOn : TEXT.deriveBranchOff)
          actions.push(actionButton('derive-branch', ICON.target(), deriveLabel,
            () => { ui.toggleDeriveBranch(node.id) }, inOnly ? 'is-on' : undefined))
        }
        // 第三轮：分组也有「＋新建会话」—— 用的是它绑定的工作区（§6 `workspaceId`）。
        // 没绑过（或绑的工作区已被删）= 这颗 + 先弹绑定弹框，点一下就知道怎么补。
        if (node.type === 'group') {
          const bound = node.workspaceId !== undefined && node.boundMissing !== true
          actions.push(actionButton('add-session', '+', bound ? TEXT.newSessionInGroup : TEXT.bindFirst,
            () => { ui.startGroupSession(node) }))
          actions.push(actionButton('bind-ws', '📁',
            bound ? (TEXT.bindChange + '（' + (node.boundPath || TEXT.bindNoPath) + '）') : TEXT.bindFirst,
            () => { ui.bindWorkspace(node) }, bound ? 'is-on' : undefined))
        }
        // 第十轮：📂 打开工作区文件夹（只有真有实体目录的行才有这一颗）。
        if (folderPath !== undefined) {
          actions.push(actionButton('open-folder', '📂', TEXT.openFolder + '（' + folderPath + '）',
            () => { ui.openFolder(folderPath) }))
        }
        actions.push(actionButton('add-group', '＋', node.inbox === true ? TEXT.newGroup : TEXT.newSubgroup, () => { ui.addGroup(node) }))
        if (node.inbox !== true) actions.push(actionButton('rename', '✎', TEXT.rename, () => { ui.beginRename(node) }))
        // 只有分组能选色：Host 半的 `groupList` 只给虚拟组放行 `color`（工作区节点的
        // 标题/路径都归 DSH 注册表，色标留给根序号轮转）。
        if (node.type === 'group') actions.push(actionButton('color', '🎨', TEXT.color, () => { ui.toggleColorPicker(node.id) }))
        if (node.type === 'group') actions.push(actionButton('remove', '🗑', TEXT.removeGroup + '（' + TEXT.removeHint + '）', () => { ui.askRemove(node.id) }))
      }
      if (opts !== undefined && Array.isArray(opts.extra)) actions.push(...opts.extra)
      const picking = ui.colorPicker === node.id
      // 删除确认只对分组有意义（「未归类」与工作区节点本来就没有 🗑）。
      const confirming = flat !== true && node.type === 'group' && ui.confirmRemove === node.id
      return h('div', {
        className: 'dnt-node-row' + (picking ? ' is-picking' : '') + (confirming ? ' is-confirming' : ''),
        key: node.id + ':row',
      }, head, actions, picking ? ColorPicker(node, ui) : null, confirming ? confirmBar(node, ui) : null)
    }

    /**
     * 第三轮：分组 ↔ 工作区绑定弹框（§6 `nodes[].workspaceId`）。
     * `binder.mode === 'create'` = 新建分组（选完才建组，用目录名当标题并进改名态）；
     * `'bind'` = 给已有分组换工作区。列表取注册表现状；「浏览文件夹…」走原生选择器，
     * 选中已注册目录直接绑，没注册就先 `workspaces.create` 再绑（Host 侧同路径幂等）。
     */
    function BinderDialog(model, ui) {
      const binder = ui.binder
      if (binder === null || binder === undefined) return null
      const needle = ui.binderQuery.trim().toLowerCase()
      const items = model.workspaces.filter((node) => {
        if (needle.length === 0) return true
        const path = node.path === undefined ? '' : node.path
        return (node.title + ' ' + path).toLowerCase().indexOf(needle) >= 0
      })
      const current = binder.mode === 'bind' && binder.workspaceId !== undefined ? 'ws:' + binder.workspaceId : undefined
      return h('div', {
        className: 'dnt-modal-layer', key: 'binder',
        onClick: () => { ui.closeBinder() },
      },
        h('div', {
          className: 'dnt-modal', role: 'dialog',
          'aria-label': binder.mode === 'bind' ? TEXT.bindTitle : TEXT.newGroupPick,
          onClick: (event) => { if (typeof event.stopPropagation === 'function') event.stopPropagation() },
        },
          h('div', { className: 'dnt-modal-head', key: 'head' },
            h('div', { className: 'dnt-modal-title', key: 'title' }, binder.mode === 'bind' ? TEXT.bindTitle : TEXT.newGroupPick),
            h('div', { className: 'dnt-modal-hint', key: 'hint' }, TEXT.bindHint),
          ),
          h('input', {
            key: 'search', className: 'dnt-modal-search', type: 'search', value: ui.binderQuery,
            placeholder: TEXT.bindSearch, 'aria-label': TEXT.bindSearch, spellCheck: false,
            onChange: (event) => { ui.setBinderQuery(event.target.value) },
          }),
          h('div', { className: 'dnt-modal-list', key: 'list', role: 'listbox' },
            items.length === 0
              ? h('div', { key: 'empty', className: 'dnt-modal-empty' }, TEXT.bindEmpty)
              : items.map(node => h('button', {
                key: node.id, type: 'button', role: 'option',
                className: 'dnt-modal-item' + (node.id === current ? ' is-on' : ''),
                'aria-selected': node.id === current,
                onClick: () => { ui.chooseBinding(node) },
              },
                h('span', { key: 'main', className: 'dnt-modal-item-main' },
                  h('span', { key: 'title', className: 'dnt-modal-item-title' }, node.title),
                  h('span', { key: 'path', className: 'dnt-modal-item-path' }, node.path === undefined ? '' : node.path),
                ),
                node.id === current ? h('span', { key: 'on', className: 'dnt-modal-item-on' }, TEXT.bindCurrent) : null,
              )),
          ),
          h('div', { className: 'dnt-modal-foot', key: 'foot' },
            h('button', {
              key: 'browse', type: 'button', className: 'dnt-btn is-primary', disabled: ui.binderBusy,
              onClick: () => { ui.browseForBinder() },
            }, ui.binderBusy ? TEXT.bindBusy : TEXT.bindBrowse),
            h('span', { key: 'spacer', className: 'dnt-modal-spacer' }),
            h('button', {
              key: 'cancel', type: 'button', className: 'dnt-btn',
              onClick: () => { ui.closeBinder() },
            }, TEXT.bindCancel),
          ),
        ),
      )
    }

    /**
     * §7.5 的放置区：会话拖到该节点的任意行（头、会话行、空提示）都归入该节点；
     * 拖到「未归类」= 清除归组（`place` 里按节点类型分派）。
     */
    function dropProps(node, ui) {
      return {
        onDragOver: (event) => {
          // 两种拖源：会话叶子（`dragging`）与节点本身（`draggingNode`）。
          if (ui.dragging === null || ui.dragging === undefined) {
            if (ui.draggingNode === null || ui.draggingNode === undefined) return
          }
          event.preventDefault()
          if (event.dataTransfer !== undefined && event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
          ui.setDropTarget(node.id)
        },
        onDragLeave: () => { ui.setDropTarget(current => (current === node.id ? null : current)) },
        onDrop: (event) => {
          event.preventDefault()
          const sessionId = ui.dragging
          const nodeId = ui.draggingNode
          ui.endDrag()
          // 节点优先：同一次拖拽只会是其中一种。
          if (nodeId !== null && nodeId !== undefined) ui.moveNode(nodeId, node)
          else if (sessionId !== null && sessionId !== undefined) ui.place(sessionId, node)
        },
      }
    }

    /** 节点头 ＋ 会话行 ＋「展开其余」的整块；块自身就是两种拖源的放置区。 */
    function blockProps(node, ui) {
      const drop = dropProps(node, ui)
      const isNodeDrag = ui.draggingNode !== null && ui.draggingNode !== undefined
      return {
        className: 'dnt-group'
          + (ui.dropTarget === node.id ? ' is-drop-target' : '')
          + (isNodeDrag && ui.dropTarget === node.id ? ' is-node-target' : ''),
        onDragOver: drop.onDragOver,
        onDragLeave: drop.onDragLeave,
        onDrop: drop.onDrop,
      }
    }

    /** 三点菜单里的一行（原生菜单是 Harness UI kit 的组件，插件不能 require，故自搭）。 */
    function menuItem(key, label, glyph, onClick) {
      return h('button', {
        key, type: 'button', role: 'menuitem',
        onClick: (event) => {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          onClick()
        },
      },
        h('span', { className: 'dnt-menu-ico', 'aria-hidden': true }, glyph),
        h('span', null, label),
      )
    }

    /**
     * 当前是不是深色主题？只读一个已知主题令牌的亮度来判断 —— 本插件不能 require
     * Harness 包，也不该假设 DSH 用什么 class/attribute 表达主题。
     * 读不到就返回 undefined（= 用浅色那档色标），绝不因为探测失败影响渲染。
     */
    function themeFlag() {
      if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return undefined
      const luminance = (raw) => {
        const text = String(raw || '').trim()
        const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
        if (hex !== null) {
          const body = hex[1].length === 3 ? hex[1].split('').map(part => part + part).join('') : hex[1]
          return (0.299 * parseInt(body.slice(0, 2), 16) + 0.587 * parseInt(body.slice(2, 4), 16) + 0.114 * parseInt(body.slice(4, 6), 16)) / 255
        }
        const rgb = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/i.exec(text)
        if (rgb === null) return undefined
        if (rgb[4] !== undefined && Number(rgb[4]) === 0) return undefined
        return (0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3])) / 255
      }
      try {
        const body = getComputedStyle(document.body)
        const fromBody = luminance(body.backgroundColor)
        if (fromBody !== undefined) return fromBody < 0.5 ? '1' : undefined
        const fromToken = luminance(body.getPropertyValue('--dsw-alias-bg-base'))
        if (fromToken !== undefined) return fromToken < 0.5 ? '1' : undefined
      } catch (error) {
        return undefined
      }
      return undefined
    }

    /** 一个节点的整块（头 ＋ 会话行 ＋ 「展开其余」），块自身就是放置区。 */
    function nodeBlock(node, ui) {
      const isCollapsed = ui.collapsed[node.id] === true
      const watermark = ui.watermarkOf(node, node.sessions)
      const visible = watermarkRows(node.sessions, watermark)
      return h('div', { key: node.id, ...blockProps(node, ui) },
        NodeRow(node, ui),
        isCollapsed
          ? null
          : visible.rows.length === 0
            ? h('div', { key: node.id + ':empty', className: 'dnt-hint' },
              ...spacers(node.depth + 1),
              h('span', { key: 'text', className: 'dnt-hint-text' }, TEXT.noSessions))
            : visible.rows
              .map(session => SessionRow(session, node.depth + 1, ui))
              .concat(visible.hiddenCount === 0 ? [] : [MoreRow(node.id, watermark, visible.hiddenCount, ui.reveal, node.depth + 1)]),
      )
    }

    /** 区块标题（片 A：置顶/未归类可折叠）。折叠位落在同一张 `collapsed` 表里：
     *  「未归类」直接用 `INBOX_ID`（与它自己的节点头**共用**一份状态，不给同一块内容两套开关），
     *  置顶用 `SEC_PINNED`（置顶行不是节点，没有别的折叠位）。标题文字保持纯文案 ——
     *  条数只进 `title`/`aria-label`，免得动到既有「区块标题文本」断言的口径。 */
    function sectionHead(key, label, count, collapsed, toggle) {
      const summary = label + '（' + count + '）'
      return h('div', { key: key, className: 'dnt-sec is-toggle' },
        h('button', {
          type: 'button', className: 'dnt-sec-toggle',
          'aria-expanded': !collapsed, 'aria-label': summary,
          title: (collapsed ? TEXT.expand : TEXT.collapse) + ' ' + summary,
          onClick: (event) => {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            toggle()
          },
        },
          h('span', { key: 'chev', className: 'dnt-chev' + (collapsed ? '' : ' open'), 'aria-hidden': true }, ICON.chev()),
          h('span', { key: 'label', className: 'dnt-sec-label' }, label),
        ))
    }

    /** 片 B 的零分组引导条：树里一个分组都没有时，告诉用户怎么建组
     *  （`addGroup(undefined)` = 根级新建，与头部那颗 ＋ 同一条链路），
     *  顺带把「建组后行尾 🎨 可选色」说出来 —— 那也是被 nodes:[] 卡住的那条验收。 */
    function groupGuide(ui) {
      return h('div', { key: 'guide', className: 'dnt-guide' },
        h('span', { key: 'text', className: 'dnt-guide-text', title: TEXT.guideColorHint }, TEXT.guideNoGroups),
        h('button', {
          key: 'new', type: 'button', className: 'dnt-guide-btn', title: TEXT.guideColorHint,
          onClick: () => { ui.addGroup(undefined) },
        }, TEXT.guideNewGroup))
    }

    /** The 树 view: every node is a collapsible section over its own Sessions. */
    function TreeView(model, ui) {
      // 折叠的祖先连带隐藏其后代；`model.nodes` 是深度优先序，父必在子之前。
      const hidden = new Set()
      for (const node of model.nodes) {
        const parentId = node.parentId
        if (parentId === null || parentId === undefined) continue
        if (ui.collapsed[parentId] === true || hidden.has(parentId)) hidden.add(node.id)
      }
      // 搜索（§7.4）：命中会话的祖先链留着（自动展开），无命中的节点整块隐藏。
      const searching = ui.query.length > 0
      const keep = new Set()
      if (searching) {
        for (const node of model.nodes) {
          if (node.sessions.length === 0) continue
          keep.add(node.id)
          for (const ancestor of ancestorChain(model.nodes, node.id)) keep.add(ancestor)
        }
      }
      const rows = []
      let sawRoot = false
      // 「置顶」独立区块（原型 `renderTree` 顶部那块）：跨工作区一条全局 pin 序。
      // 与原型有意不同的一点：搜索时按同一命中口径过滤（§7.4「仅显示命中会话」），
      // 原型那块无视搜索词、会漏出未命中的置顶行。
      const pinnedAll = Array.isArray(model.pinnedSessions) ? model.pinnedSessions : []
      // `ui.query` is the raw input; the model lowercases its own copy — mirror that here.
      const needle = typeof ui.query === 'string' ? ui.query.trim().toLowerCase() : ''

      // 第七轮「正在运行」映射区（§7.13）：树视图**顶部**、置顶**之上**（D16），跨工作区 /
      // 未归类一把聚合；一条都没有时整块不出现（不留空标题）。搜索按 §7.4 同一命中口径过滤（D23）。
      const runningAll = Array.isArray(model.runningSessions) ? model.runningSessions : []
      const runningRows = needle.length === 0
        ? runningAll
        : runningAll.filter(session => sessionTitle(session).toLowerCase().includes(needle))
      const runningCollapsed = ui.collapsed[SEC_RUNNING] === true
      if (runningRows.length > 0) {
        // 块内水位与节点同一套：基线 5 ＋「展开其余」每次 +3（D19），键 `sec:running`。
        const watermark = ui.watermarkOf({ id: SEC_RUNNING }, runningRows)
        const visible = watermarkRows(runningRows, watermark)
        rows.push(sectionHead('sec-running', TEXT.sectionRunning, runningRows.length, runningCollapsed, () => { ui.toggle(SEC_RUNNING) }))
        if (!runningCollapsed) {
          for (const session of visible.rows) {
            rows.push(SessionRow(session, 0, ui, {
              noDrag: true,
              zone: 'running',
              pathChip: true,
              chip: model.runningChips === undefined ? undefined : model.runningChips.get(session.id),
              waiting: model.runningWaiting !== undefined && model.runningWaiting.has(session.id),
            }))
          }
          if (visible.hiddenCount > 0) rows.push(MoreRow(SEC_RUNNING, watermark, visible.hiddenCount, ui.reveal, 0))
        }
      }
      // 第八轮「近期会话」块（§7.14 / D25–D31）：运行区**之下**、置顶**之上**（D25）；
      // 只在树视图出现（D30，同 D24）；一条都没有时整块不出现（不留空标题）。
      // 硬上限 5 条、**没有「展开其余」**（D31）。搜索按 §7.4 同一命中口径**先**过滤、
      // **再**截断 5 条 —— 这样排名第 6 及以后的近期会话在搜索态也不会被硬上限吃掉。
      const recentAll = Array.isArray(model.recentSessions) ? model.recentSessions : []
      const recentIn = recentAll.filter(session => withinRecentWindow(session, ui.now))
      const recentRows = (needle.length === 0
        ? recentIn
        : recentIn.filter(session => sessionTitle(session).toLowerCase().includes(needle))
      ).slice(0, RECENT_MAX)
      const recentCollapsed = ui.collapsed[SEC_RECENT] === true
      if (recentRows.length > 0) {
        rows.push(sectionHead('sec-recent', TEXT.sectionRecent, recentRows.length, recentCollapsed, () => { ui.toggle(SEC_RECENT) }))
        if (!recentCollapsed) {
          for (const session of recentRows) {
            rows.push(SessionRow(session, 0, ui, {
              noDrag: true,
              zone: 'recent',
              pathChip: true,
              chip: model.recentChips === undefined ? undefined : model.recentChips.get(session.id),
            }))
          }
        }
      }
      const pinnedRows = needle.length === 0
        ? pinnedAll
        : pinnedAll.filter(session => sessionTitle(session).toLowerCase().includes(needle))
      const pinnedCollapsed = ui.collapsed[SEC_PINNED] === true
      if (pinnedRows.length > 0) {
        rows.push(sectionHead('sec-pinned', TEXT.sectionPinned, pinnedRows.length, pinnedCollapsed, () => { ui.toggle(SEC_PINNED) }))
        if (!pinnedCollapsed) {
          for (const session of pinnedRows) {
            rows.push(SessionRow(session, 0, ui, { noDrag: true, zone: 'pinned', chip: model.pinnedWs === undefined ? undefined : model.pinnedWs.get(session.id) }))
          }
        }
      }
      for (const node of model.nodes) {
        if (hidden.has(node.id)) continue
        if (searching && !keep.has(node.id)) continue
        // 片 A：「未归类」的区块标题也可折叠（与它自己的节点头共用 `INBOX_ID` 那一位）。
        if (node.id === INBOX_ID) {
          rows.push(sectionHead('sec-inbox', TEXT.sectionInbox, node.sessions.length, ui.collapsed[node.id] === true, () => { ui.toggle(node.id) }))
        } else if (node.parentId === null && sawRoot === false) {
          sawRoot = true
          rows.push(h('div', { key: 'sec-workspaces', className: 'dnt-sec' }, TEXT.sectionWorkspaces))
          // 片 B：没有任何分组时给一条引导（搜索态不给，免得挡住命中结果）。
          if (!searching && model.groups.length === 0) rows.push(groupGuide(ui))
        }
        rows.push(nodeBlock(node, ui))
      }
      if (searching && keep.size === 0 && pinnedRows.length === 0) rows.push(h('div', { key: 'no-match', className: 'dnt-empty' }, TEXT.noMatch))
      return rows
    }

    /**
     * The 平铺 view: the same batch of data, no collapse state, groups/placements
     * ignored (§7.3), inbox last. Rows come from each node's own `flat` list,
     * so the watermark must be computed over the very same list.
     */
    function FlatView(model, ui) {
      // 平铺忽略分组与归属（§7.3），但搜索仍然生效：只留平铺侧有命中的工作区。
      return model.workspaces.concat([model.inbox])
        .filter(node => ui.query.length === 0 || node.flat.length > 0)
        .map((node) => {
        const watermark = ui.watermarkOf(node, node.flat)
        const visible = watermarkRows(node.flat, watermark)
        return h('div', { key: node.id, ...blockProps(node, ui) },
          NodeRow(node, ui, {
            flat: true,
            sessions: node.flat,
            extra: node.inbox === true
              ? []
              : [actionButton('add-session', '+', TEXT.newSession, () => { ui.startSession(node.workspaceId) })],
          }),
        visible.rows.length === 0
          ? h('div', { key: node.id + ':empty', className: 'dnt-hint' },
            ...spacers(1),
            h('span', { key: 'text', className: 'dnt-hint-text' }, TEXT.noSessions))
          : visible.rows
            .map(session => SessionRow(session, 1, ui))
            .concat(visible.hiddenCount === 0 ? [] : [MoreRow(node.id, watermark, visible.hiddenCount, ui.reveal, 1)]),
        )
      })
    }

    /* ------------------------------------------------------------------ view state */

    /** Same-origin base for the Host route; '' keeps the call relative when absent. */
    function viewOrigin() {
      return typeof window === 'object' && window !== null && typeof window.location === 'object'
        ? String(window.location.origin || '')
        : ''
    }

    /** Read the Host-held view state; any failure degrades to `undefined` = defaults. */
    async function loadViewState() {
      try {
        const response = await fetch(viewOrigin() + STATE_API, { method: 'GET', cache: 'no-store' })
        if (response === undefined || response.ok !== true) return undefined
        const payload = await response.json()
        if (payload === null || typeof payload !== 'object' || payload.ok !== true) return undefined
        return normalizeViewState(payload.state)
      } catch (error) {
        // No Host route (or a transport hiccup): the tree renders with defaults.
        return undefined
      }
    }

    /** Best-effort write; a failed save never disturbs the tree the user is looking at. */
    async function saveViewState(state) {
      try {
        await fetch(viewOrigin() + STATE_API, {
          method: 'PUT',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ state }),
        })
      } catch (error) {
        // Persistence is an enhancement, not a requirement: stay quiet.
      }
    }

    /**
     * Host shape → Client shape: every field defaulted.
     * A v1 record has no `nodes`/`placements` — it opens as an ungrouped tree
     * (that is the whole migration on this side; the Host normalizes it at rest).
     *
     * 第六轮：`marks`（「展开其余」的水位）**不再从记录恢复**，恒为空 —— 展开水位是
     * 内存态，重开面板即回到 `WATERMARK_BASE` 条（用户 2026-12-12 拍板）。记录里
     * 遗留的 `revealed` 键由 Host 半照旧读写存储（形状不变、不需要重启），客户端只是
     * 不再读它 —— 也就是「旧记录里的展开量作废，但不碰数据」。
     */
    function normalizeViewState(value) {
      if (value === null || typeof value !== 'object') return undefined
      const collapsed = {}
      if (value.collapsed !== null && typeof value.collapsed === 'object') {
        for (const [key, flag] of Object.entries(value.collapsed)) if (flag === true) collapsed[key] = true
      }
      return {
        view: value.view === 'flat' ? 'flat' : 'tree',
        collapsed,
        marks: {},
        nodes: normalizeGroups(value.nodes),
        placements: normalizePlacements(value.placements),
        overrides: normalizeOverrides(value.wsOverride),
        // §7.1 的推导设置（v5 起 `{enabled, only}`）：老记录（v4 及以前）是布尔、更老的缺键，
        // 一律按「开着、不限分支」读 —— 那正是它当年的行为；布尔 `false` 仍读成「整体关掉」。
        derive: normalizeDerive(value.derive),
      }
    }

    /**
     * 第六轮起 `revealed` 恒为空：展开水位不落盘（内存态）。
     * 保留这个函数只为让落盘形状与 Host 半（`index.js:257` 的 `revealed`）逐字对齐 ——
     * 写出去的永远是一个空对象，`wireReveals` 这个位置也就是「字段仍在、内容不再有」。
     */
    function wireReveals() {
      return {}
    }

    /**
     * 视图状态在 Host 侧的规范 JSON；同值比较用它，避免把同一份状态重复写回。
     * 版本 6 = §6 的 `nodes`（含 `workspaceId`）/`placements`/`wsOverride`/`derive{enabled,only}`
     * 一并落盘（键序固定，`derive` 内层也是 enabled → only，同值比较才可靠）。
     * `revealed` 是历史键：第六轮起恒为空（见 `wireReveals`）。
     */
    function viewStateJson(view, collapsed, marks, groups, placements, overrides, derive) {
      const setting = normalizeDerive(derive)
      return JSON.stringify({
        version: RECORD_VERSION,
        view,
        collapsed,
        revealed: wireReveals(),
        nodes: groups,
        placements,
        wsOverride: overrides,
        derive: { enabled: setting.enabled, only: setting.only },
      })
    }

    /**
     * The `sidebar.workspaces` occupant (DESIGN.md §5). Owner props supply the
     * shell fold state; framework props supply the data reads; the injected
     * face supplies the actions this version drives (open / addWorkspace /
     * startSession / renameWorkspace).
     */
    function NavTreeBrowser(props) {
      const { wide, expandSidebar, useWorkspaces, useSessions, useSessionStatus, useSectionScroller, open, addWorkspace, startSession, renameWorkspace, renameSession, renderSlot, archiveSession, pinSession, unpinSession, pickDirectory, createWorkspace, createGroupSession, openFolder: openFolderInDesktop } = props
      const [view, setView] = React.useState('tree')
      const [collapsed, setCollapsed] = React.useState(() => ({}))
      // P1-b 第一项：每个节点「展开其余」的水位（Infinity = 全放）。
      const [marks, setMarks] = React.useState(() => ({}))
      // §6 的两张表：用户自建分组（`nodes`）与会话的单值归属（`placements`）。
      // 二者只描述「导航树怎么摆」，与 DSH 的工作区/会话注册表无关。
      const [groups, setGroups] = React.useState(() => [])
      const [placements, setPlacements] = React.useState(() => ({}))
      // §6 `wsOverride`：工作区节点的「显示父」（手工改挂），与 placements 同一份记录。
      const [overrides, setOverrides] = React.useState(() => ({}))
      // §7.1 的推导设置（v5 记录键 `derive`）：`enabled` 默认开，关掉即整棵树只认手工覆盖；
      // `only` 是**分支白名单**（空 = 全部分支都参与推导），关掉全局时**保留名单**。
      const [derive, setDerive] = React.useState(() => ({ enabled: true, only: [] }))
      // 手动选色（§6 `nodes[].color`）：当前展开取色板的节点 id（同一时刻只开一个）。
      const [colorPicker, setColorPicker] = React.useState(null)
      // 第三轮：分组 ↔ 工作区绑定弹框。`binder` = null（关着）或
      // `{ mode: 'create', parentId }` / `{ mode: 'bind', nodeId, workspaceId }`。
      const [binder, setBinder] = React.useState(null)
      const [binderQuery, setBinderQuery] = React.useState('')
      const [binderBusy, setBinderBusy] = React.useState(false)
      // §7.4 的搜索词：纯视图态，不落盘。
      const [query, setQuery] = React.useState('')
      // 改名：行内输入框的草稿；`committed` 挡住 Enter 之后紧跟的 blur 二次提交。
      const [editing, setEditing] = React.useState(null)
      const committed = React.useRef(false)
      // 会话行改名：与节点改名**分开一份状态**（提交路径不同：走 `sessions.retain().session.rename()`）。
      const [sessionEdit, setSessionEdit] = React.useState(null)
      const sessionCommitted = React.useRef(false)
      // 删除分组的两步确认：待确认的节点 id（未确认 = null，此时不会删任何东西）。
      const [confirmRemove, setConfirmRemove] = React.useState(null)
      // 拖拽：dragover 阶段读不到 dataTransfer，故自己记住源会话 id ＋ 当前放置区高亮。
      const [dragging, setDragging] = React.useState(null)
      // 节点拖拽的源（组 / 工作区）；与 `dragging`（会话叶子）互斥，同一次拖拽只有一个非空。
      const [draggingNode, setDraggingNode] = React.useState(null)
      // 会话行三点菜单：`{sessionId, x, y}`（同一时刻只开一个）。
      const [menu, setMenu] = React.useState(null)
      // 一次性提示：`null` = 不显示；字符串 = 纯文案（复制成功/失败），
      // `{text, action}` = 带一颗动作按钮（删除分组后的「撤销」）。
      const [toast, setToast] = React.useState(null)
      const [dropTarget, setDropTarget] = React.useState(null)
      // 持久化：Host 侧记录异步取回；**取回前不写回**，否则初始默认值会盖掉上次的视图状态。
      const [restored, setRestored] = React.useState(false)
      // 已写回 Host 的载荷；用来避免「取回后立刻把同一份状态原样写回去」。
      const lastSaved = React.useRef('')

      const workspaceItems = useWorkspaces(state => state.items)
      const archivedIds = useWorkspaces(state => state.archivedSessionIds)
      const list = useSessions(state => state)
      // 关注态与原生取自同一处：`useSessionStatus(s => s)` 快照（跑/等答复/未读完成）
      // ＋ `list.projectionsBySession` 的子代理目录（有子代理在跑）。
      const sessionStatuses = typeof useSessionStatus === 'function' ? useSessionStatus(state => state) : undefined
      const scroller = useSectionScroller !== undefined ? useSectionScroller() : undefined
      // 置顶集合与「现在」：置顶取自工作区快照（原生 `tree.ts:60` 同源），时间列按它算相对时间。
      const pinnedIds = useWorkspaces(state => state.pinnedSessionIds)
      const pinned = React.useMemo(() => new Set(pinnedIds || []), [pinnedIds])
      const now = Date.now()

      const currentId = React.useMemo(() => findCurrentSession(list), [list])
      const model = React.useMemo(
        () => buildModel(workspaceItems, archivedIds, list, {
          nodes: groups, placements, wsOverride: overrides, pinned, query, derive, currentId,
          statuses: sessionStatuses,
        }),
        [workspaceItems, archivedIds, list, groups, placements, overrides, pinned, query, derive, currentId, sessionStatuses],
      )
      /**
       * 片 A「当前路径默认展开」的两个小件：
       * `userToggled` = 本次挂载里**手动折叠过**的节点 id（手动优先，自动展开不再抢回来）；
       * `collapsedRef` = 每次渲染写一份「渲染出来的折叠表」，让 `toggle` 按**看到的**状态取反
       * （自动展开的节点点一下必须真的折叠，而不是照记录里的旧位再"展开"一次）。
       */
      const userToggled = React.useRef(new Set())
      const collapsedRef = React.useRef({})
      /**
       * 第九轮「点顶部区块 → 定位原位置」（§7.15）：**一次性内存态**请求 `{ sessionId, nodeId, nonce }`。
       * nonce 让「同一行再点一次」也能重新滚动；不落盘、不进记录形状、不加定时器。
       */
      const [locate, setLocate] = React.useState(null)
      const locatedEl = React.useRef(null)
      const nodeById = React.useMemo(() => new Map(model.nodes.map(node => [node.id, node])), [model])
      /**
       * 被点中那条会话的祖先链：强制展开到**用户自己再点一次折叠**为止
       * （`toggle()` 会把它从这份名单里摘掉）。与 `userToggled` 正好相反的一本账。
       */
      const forcedOpen = React.useRef(new Set())
      const effectiveCollapsed = React.useMemo(() => {
        const out = { ...collapsed }
        for (const id of model.currentChain) if (!userToggled.current.has(id)) delete out[id]
        for (const id of forcedOpen.current) delete out[id]
        return out
      }, [collapsed, model, locate])
      collapsedRef.current = effectiveCollapsed
      const toggle = React.useCallback((nodeId) => {
        userToggled.current.add(nodeId)
        forcedOpen.current.delete(nodeId)
        const next = collapsedRef.current[nodeId] !== true
        setCollapsed(previous => ({ ...previous, [nodeId]: next }))
        // 第六轮「重新展开回到 5 条」：折叠即清掉该节点的展开水位，再展开从基线重来。
        if (next === true) {
          setMarks(previous => {
            if (previous[nodeId] === undefined) return previous
            const kept = { ...previous }
            delete kept[nodeId]
            return kept
          })
        }
      }, [])
      const reveal = React.useCallback((nodeId, watermark, hiddenCount) => {
        setMarks(previous => ({
          ...previous,
          [nodeId]: hiddenCount <= WATERMARK_STEP ? Infinity : watermark + WATERMARK_STEP,
        }))
      }, [])
      /**
       * 第九轮（§7.15）：「焦点带回原位置」的一条完整动作 ——
       * ① 展开祖先链（`effectiveCollapsed` 吃 `locateChain`）；
       * ② 把该节点水位抬到**至少能看见它**（内存态：折叠即复位、重开面板回 5 条，同 §7.12）；
       * ③ 渲染后滚动到那一行（ref 只挂在节点内原行，见 `SessionRow`）。
       * ③ 的 DOM 动作放在 effect 里，测试环境的渲染树没有真实 DOM 时自动跳过。
       */
      const locateSession = React.useCallback((sessionId) => {
        const nodeId = model.sessionNode === undefined ? undefined : model.sessionNode.get(sessionId)
        if (nodeId === undefined) {
          setLocate(null)
          return
        }
        // ① 祖先链进「强制展开」名单（`effectiveCollapsed` 每次重渲都会让位）。
        let cursor = nodeId
        while (cursor !== undefined && cursor !== null && forcedOpen.current.size <= MAX_DEPTH) {
          if (forcedOpen.current.has(cursor)) break
          forcedOpen.current.add(cursor)
          const parent = nodeById.get(cursor)
          cursor = parent === undefined ? undefined : parent.parentId
        }
        const node = model.nodes.find(candidate => candidate.id === nodeId)
        if (node !== undefined && Array.isArray(node.sessions)) {
          const index = node.sessions.findIndex(row => row.id === sessionId)
          if (index >= 0) {
            // 水位按「非空会话」计数（blank 行永远显示，不占水位）。
            const needed = node.sessions.slice(0, index + 1).filter(row => row.blank !== true).length
            setMarks(previous => {
              const current = previous[nodeId]
              const raised = current === undefined || current < needed ? needed : current
              return current === raised ? previous : { ...previous, [nodeId]: raised }
            })
          }
        }
        locatedEl.current = null
        setLocate({ sessionId, nodeId, nonce: Date.now() })
      }, [model, nodeById])
      const captureLocated = React.useCallback((sessionId, element) => {
        if (locate !== null && locate.sessionId === sessionId) locatedEl.current = element
      }, [locate])
      React.useEffect(() => {
        if (locate === null) return undefined
        const element = locatedEl.current
        if (element === null || element === undefined || typeof element.scrollIntoView !== 'function') return undefined
        try {
          element.scrollIntoView({ block: 'center', behavior: 'smooth' })
        } catch (error) {
          element.scrollIntoView()
        }
        return undefined
      }, [locate])
      const watermarkOf = React.useCallback(
        (node, rows) => nodeWatermark(node, rows, marks, currentId, list, sessionStatuses),
        [marks, currentId, list, sessionStatuses],
      )

      /**
       * 第三轮：新建分组先弹「选择工作区」框（用户 2026-12-11 需求①）。
       * 真正的落库在 `applyBinding`：选好工作区才有 `workspaceId`，分组行的 + 才有落点。
       */
      const addGroup = React.useCallback((node) => {
        const parentId = node === undefined || node === null || node.type === 'inbox' ? null : node.id
        setBinderQuery('')
        setBinderBusy(false)
        setBinder({ mode: 'create', parentId })
      }, [])

      /** 给已有分组换工作区（分组行尾 📁）。 */
      const bindWorkspace = React.useCallback((node) => {
        setBinderQuery('')
        setBinderBusy(false)
        setBinder({ mode: 'bind', nodeId: node.id, workspaceId: node.workspaceId })
      }, [])

      const closeBinder = React.useCallback(() => {
        setBinder(null)
        setBinderQuery('')
        setBinderBusy(false)
      }, [])

      /**
       * 弹框里选中一个工作区。`create` 模式：建组、标题取**目录名**（用户可当场改名）、
       * 记下 `workspaceId`；`bind` 模式：只改那条记录的绑定。
       */
      const applyBinding = React.useCallback((workspace) => {
        if (binder === null || binder === undefined) return
        if (binder.mode === 'bind') {
          setGroups(previous => previous.map(group => (group.id === binder.nodeId ? { ...group, workspaceId: workspace.workspaceId } : group)))
          closeBinder()
          return
        }
        const id = GROUP_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
        // 用户拍板：选完文件夹自动用**文件夹名**当分组名（拿不到路径才退回工作区标题）。
        const title = basename(workspace.path) || workspace.title || TEXT.newGroup
        const parentId = binder.parentId === undefined ? null : binder.parentId
        setGroups((previous) => {
          const siblings = previous.filter(group => group.parentId === parentId)
          const order = siblings.reduce((max, group) => Math.max(max, group.order), -1) + 1
          return previous.concat([{ id, title, parentId, order, workspaceId: workspace.workspaceId }])
        })
        closeBinder()
        committed.current = false
        setEditing({ nodeId: id, draft: title })
      }, [binder, closeBinder])

      const chooseBinding = React.useCallback((node) => {
        applyBinding({ workspaceId: node.workspaceId, title: node.title, path: node.path })
      }, [applyBinding])

      /**
       * 「浏览文件夹…」：原生选择器 → 目录已注册就直接绑，未注册就 `workspaces.create`
       * （Host 对同路径幂等）再绑。失败只弹一次提示，不把弹框卡死。
       */
      const browseForBinder = React.useCallback(() => {
        if (binderBusy) return
        setBinderBusy(true)
        const settle = () => { setBinderBusy(false) }
        Promise.resolve()
          .then(() => pickDirectory())
          .then((path) => {
            if (typeof path !== 'string' || path.length === 0) return undefined
            const known = model.workspaces.find(node => normalizedPath(node.path) === normalizedPath(path))
            if (known !== undefined) { applyBinding(known); return undefined }
            return Promise.resolve(createWorkspace(path)).then((view) => {
              if (view === undefined || view === null || typeof view.workspaceId !== 'string') throw new Error('workspaces.create returned no WorkspaceView')
              applyBinding({ workspaceId: view.workspaceId, title: view.title, path: view.path })
              return undefined
            })
          })
          .catch((error) => {
            console.warn(TEXT.bindFailed, error)
            setToast({ text: TEXT.bindFailed })
          })
          .then(settle, settle)
      }, [binderBusy, pickDirectory, createWorkspace, applyBinding, model])

      const beginRename = React.useCallback((node) => {
        committed.current = false
        setEditing({ nodeId: node.id, draft: node.title })
      }, [])
      const cancelRename = React.useCallback(() => {
        committed.current = true
        setEditing(null)
      }, [])
      const setDraft = React.useCallback((draft) => {
        setEditing(current => (current === null ? null : { ...current, draft }))
      }, [])
      /**
       * 提交改名：分组改本插件自己的标题；工作区节点走 `ctx.workspaces.rename`
       * ——是真改 DSH 注册表里的标题（Host 侧据此持久化），不是改我们的记录。
       */
      const commitRename = React.useCallback(() => {
        if (editing === null || committed.current) return
        committed.current = true
        const title = editing.draft.trim()
        setEditing(null)
        if (title.length === 0) return
        if (editing.nodeId.startsWith(WORKSPACE_PREFIX)) {
          renameWorkspace(editing.nodeId.slice(WORKSPACE_PREFIX.length), title)
          return
        }
        setGroups(previous => previous.map(group => (group.id === editing.nodeId ? { ...group, title } : group)))
      }, [editing, renameWorkspace])

      /**
       * 会话行改名。原生 WC 的「菜单 → 重命名 / 双击标题」走 `sessions.retain(...)`
       * `.session.rename()` 再弹它自己的对话框；接管后那两个入口随行内菜单一起下线，
       * 这里自搭一个行内输入框（与节点改名同一套手感：Enter 提交 / Esc 取消 / 失焦提交）。
       * 草稿口径对齐原生 `RenameSession.tsx`：未命名会话从空串起步、**必须有名字**；
       * 有标题的会话允许清空 —— Host 侧会归一化，原生也不拦「没有改动」的提交。
       */
      const beginSessionRename = React.useCallback((session) => {
        if (session === undefined || session === null || typeof session.id !== 'string') return
        sessionCommitted.current = false
        setSessionEdit({
          sessionId: session.id,
          draft: session.blank === true ? '' : sessionTitle(session),
          blank: session.blank === true,
        })
      }, [])
      const cancelSessionRename = React.useCallback(() => {
        sessionCommitted.current = true
        setSessionEdit(null)
      }, [])
      const setSessionDraft = React.useCallback((draft) => {
        setSessionEdit(current => (current === null ? null : { ...current, draft }))
      }, [])
      const commitSessionRename = React.useCallback(() => {
        if (sessionEdit === null || sessionCommitted.current) return
        sessionCommitted.current = true
        const title = sessionEdit.draft.trim()
        const sessionId = sessionEdit.sessionId
        const unnamed = sessionEdit.blank === true
        setSessionEdit(null)
        if (title.length === 0 && unnamed) return
        const fail = (error) => {
          console.warn(TEXT.sessionRenameFailed, error)
          setToast(TEXT.sessionRenameFailedToast)
        }
        if (typeof renameSession !== 'function') { fail('the injected face has no renameSession'); return }
        try {
          const call = renameSession(sessionId, title)
          if (call !== undefined && call !== null && typeof call.then === 'function') {
            call.then((succeeded) => { if (succeeded !== true) fail('the rename never reached the Host') }, fail)
          }
        } catch (error) {
          fail(error)
        }
      }, [sessionEdit, renameSession])

      /** 进入 / 退出删除确认态（点 🗑 只到这一步，真正删除在 `removeGroup`）。 */
      const askRemove = React.useCallback((nodeId) => { setConfirmRemove(nodeId) }, [])

      /**
       * 第十轮（§7.16）：行尾 📂「打开工作区文件夹」。请求交给 Host 的原生桌面面执行，
       * 这里只管回执：成功不打扰（资源管理器自己会弹出来），不支持/失败给一次性提示。
       * 注入面缺失（服务不在或被降级）时同步失败，也要有提示，不能点了没动静。
       */
      const openWorkspaceFolder = React.useCallback((path) => {
        let pending
        try {
          pending = openFolderInDesktop(path)
        } catch (error) {
          console.warn(TEXT.openFolderFailedLog, error)
          setToast(TEXT.openFolderFailed)
          return
        }
        Promise.resolve(pending).then((result) => {
          if (result !== null && result !== undefined && result.ok === true) return
          setToast(result !== null && result !== undefined && result.reason === 'unsupported'
            ? TEXT.openFolderUnsupported
            : TEXT.openFolderFailed)
        }, (error) => {
          console.warn(TEXT.openFolderFailedLog, error)
          setToast(TEXT.openFolderFailed)
        })
      }, [openFolderInDesktop])
      const cancelRemove = React.useCallback(() => { setConfirmRemove(null) }, [])

      /**
       * 撤销一次删除：把快照里的分组、归属、改挂原样放回。快照只含被删的那几条，
       * 之后新建的分组/归属不受影响（合并时已有值优先）。
       */
      const restoreRemoved = React.useCallback((snapshot) => {
        setToast(null)
        setGroups((previous) => {
          const seen = new Set(previous.map(group => group.id))
          return previous.concat(snapshot.groups.filter(group => !seen.has(group.id)))
        })
        setPlacements(previous => ({ ...snapshot.placements, ...previous }))
        setOverrides(previous => ({ ...snapshot.overrides, ...previous }))
      }, [])

      /**
       * 删除分组（**只在确认后调用**）：连同后代一起移除，其中会话的 placement 清掉 →
       * 回其工作区/「未归类」。删除前留一份快照，删除后给一次「撤销」机会。
       */
      const removeGroup = React.useCallback((nodeId) => {
        const doomed = descendantsOf(groups, nodeId)
        const target = groups.find(group => group.id === nodeId)
        // 撤销快照：被删的这几条分组 ＋ 指向它们的归属/改挂（恢复即原样放回）。
        const snapshot = {
          groups: groups.filter(group => doomed.has(group.id)),
          placements: Object.fromEntries(Object.entries(placements).filter(([, placement]) => doomed.has(placement.nodeId))),
          overrides: Object.fromEntries(Object.entries(overrides).filter(([, nodeId]) => doomed.has(nodeId))),
        }
        setConfirmRemove(null)
        setGroups(previous => previous.filter(group => !doomed.has(group.id)))
        setPlacements((previous) => {
          let changed = false
          const next = { ...previous }
          for (const [sessionId, placement] of Object.entries(next)) {
            if (doomed.has(placement.nodeId)) { delete next[sessionId]; changed = true }
          }
          return changed ? next : previous
        })
        setEditing(current => (current !== null && doomed.has(current.nodeId) ? null : current))
        setColorPicker(current => (current !== null && doomed.has(current) ? null : current))
        // 被删分组下的工作区改挂也要一并清掉，否则它们会指向一个不存在的父（§7.1 兜底会留根，
        // 但记录里不该留下悬空引用）。
        setOverrides((previous) => {
          let changed = false
          const next = { ...previous }
          for (const [workspaceId, nodeId] of Object.entries(next)) {
            if (doomed.has(nodeId)) { delete next[workspaceId]; changed = true }
          }
          return changed ? next : previous
        })
        // 删除后给一次「撤销」（Toast 上的按钮，6 秒内可点；见下面的 toast 定时器）。
        setToast({
          text: named(TEXT.removedToast, target === undefined ? TEXT.groupFallback : target.title),
          action: { label: TEXT.undo, run: () => { restoreRemoved(snapshot) } },
        })
      }, [groups, placements, overrides, restoreRemoved])

      /**
       * 把会话放进某个节点（§7.5 第 1 条「归入该节点」）。落「未归类」= 清除归属
       * （§7.2 收件箱里没有顺序概念）。
       *
       * 第五轮（用户 2026-12-12）起**排序完全按时间**，所以这里写的 `order` 只是兼容键：
       * Host schema 要 `{nodeId, order}`，而显示顺序由 `orderSessions` 按 `updatedAt` 决定。
       * 同一节点其余行的 order 一并重排，只为让记录里「节点内 order 连续」这条老不变量不破。
       */
      const place = React.useCallback((sessionId, node) => {
        if (node === undefined || node === null) return
        setPlacements((previous) => {
          if (node.id === INBOX_ID) {
            const ids = node.sessions.map(session => session.id)
            if (!ids.includes(sessionId)) ids.push(sessionId)
            let changed = false
            const next = { ...previous }
            for (const id of ids) {
              if (next[id] !== undefined) { delete next[id]; changed = true }
            }
            return changed ? next : previous
          }
          const rows = node.sessions.map(session => session.id).filter(id => id !== sessionId)
          rows.push(sessionId)
          const next = { ...previous }
          rows.forEach((id, index) => { next[id] = { nodeId: node.id, order: index } })
          return next
        })
      }, [])

      /**
       * 分组行的 +（第三轮，用户拍板语义）：在该分组绑定的工作区里新建会话，并把它归入本分组。
       * 会话本身照旧登记进 DSH 的工作区（`sessions.create({workspaceId})`），所以关掉本插件后
       * 原生侧也一致；「归入分组」只是本插件的一条 `placements` 记录（§7.2 主归属唯一）。
       * 没绑过或绑的工作区已被删 ⇒ 这颗 + 先弹绑定框（不给用户一个点了没反应的按钮）。
       */
      const startGroupSession = React.useCallback((node) => {
        const workspaceId = node.workspaceId
        if (typeof workspaceId !== 'string' || workspaceId.length === 0 || node.boundMissing === true) {
          bindWorkspace(node)
          return
        }
        Promise.resolve()
          .then(() => createGroupSession(workspaceId))
          .then((sessionId) => {
            if (typeof sessionId !== 'string' || sessionId.length === 0) return
            place(sessionId, node)
            open(sessionId)
          })
          .catch((error) => {
            console.warn(TEXT.newSessionFailed, error)
            setToast({ text: TEXT.newSessionFailed })
          })
      }, [bindWorkspace, createGroupSession, place, open])

      const beginDrag = React.useCallback((sessionId) => { setDraggingNode(null); setDragging(sessionId) }, [])
      const beginNodeDrag = React.useCallback((nodeId) => { setDragging(null); setDraggingNode(nodeId) }, [])
      const endDrag = React.useCallback(() => {
        setDragging(null)
        setDraggingNode(null)
        setDropTarget(null)
      }, [])

      /**
       * §7.5 的节点投放：组 → 改自己的 `parentId`；工作区 → 写 `wsOverride`
       * （只改显示父，不动磁盘目录、不改 DSH 注册表）；投到「未归类」= 回到根。
       * 拖进自己的子树会被拒（虽然 buildModel 有环兜底，但不该产生脏数据）。
       */
      const moveNode = React.useCallback((dragId, target) => {
        if (dragId === target.id) return
        if (ancestorChain(model.nodes, target.id).includes(dragId)) return
        if (dragId.startsWith(WORKSPACE_PREFIX)) {
          const workspaceId = dragId.slice(WORKSPACE_PREFIX.length)
          setOverrides((previous) => {
            const next = { ...previous }
            // 落「未归类」= **强制留根**（`__root__` 哨兵）：删掉覆盖会被目录推导重新收编，
            // 而用户拖到「未归类」想要的正是「别自动挂载了，就放根上」。
            if (target.id === INBOX_ID) next[workspaceId] = ROOT_OVERRIDE
            else next[workspaceId] = target.id
            return next
          })
          return
        }
        setGroups((previous) => previous.map(group => (
          group.id === dragId ? { ...group, parentId: target.id === INBOX_ID ? null : target.id } : group
        )))
      }, [model])

      /** 「手动改挂」chip：清掉覆盖 → 回到 §7.1 的目录推导（没有目录父就留在根）。 */
      const restoreAuto = React.useCallback((node) => {
        if (node === undefined || node === null || node.workspaceId === undefined) return
        setOverrides((previous) => {
          if (previous[node.workspaceId] === undefined) return previous
          const next = { ...previous }
          delete next[node.workspaceId]
          return next
        })
      }, [])

      /**
       * §7.1「仅此分支」（v5 `derive.only`）：把该工作区节点在名单里**加/去**。
       * 名单为空 = 全部分支照旧参与推导；一旦有名字，就只有名单里的节点还能拿到推导父
       * —— 其余留根（但照样可以当别人的推导父，§6）。只动本插件自己的记录，不碰 DSH 注册表；
       * **不动 `enabled`**（关掉全局只是暂停推导，名单原样留着）。
       */
      const toggleDeriveBranch = React.useCallback((nodeId) => {
        if (typeof nodeId !== 'string' || !nodeId.startsWith(WORKSPACE_PREFIX)) return
        setDerive((current) => {
          const only = normalizeOnly(current.only.includes(nodeId)
            ? current.only.filter(id => id !== nodeId)
            : current.only.concat([nodeId]))
          return { enabled: current.enabled, only }
        })
      }, [])

      /**
       * §6 手动选色：把 `color` 写进该分组的记录（白名单外的值 = 清掉，回到自动轮转），
       * 随即收起取色板。只动本插件自己的 `nodes`，不碰 DSH 注册表；落盘走既有防抖。
       */
      const setGroupColor = React.useCallback((nodeId, color) => {
        const next = COLORS.includes(color) ? color : undefined
        setGroups(previous => previous.map(group => (
          group.id === nodeId ? { ...group, color: next } : group
        )))
        setColorPicker(null)
      }, [])
      /** 取色板开合（同一时刻只开一个）：再点一次同一颗即收起。 */
      const toggleColorPicker = React.useCallback((nodeId) => {
        setColorPicker(current => (current === nodeId ? null : nodeId))
      }, [])

      /**
       * 会话行内动作：只调注入面（`ctx.uiWorkspace.*`），本插件不碰会话数据本身。
       * 方法缺失或失败都只告警/静默 —— 一次失败绝不该把整棵树带崩。
       */
      const callSessionAction = React.useCallback((name, fn, sessionId) => {
        if (typeof fn !== 'function') {
          console.warn('[nav-tree] session action unavailable (the injected face lacks it after takeover): ' + name)
          return
        }
        try {
          const result = fn(sessionId)
          if (result !== undefined && result !== null && typeof result.catch === 'function') {
          result.catch((error) => { console.warn('[nav-tree] ' + name + ' failed:', error) })
          }
        } catch (error) {
          console.warn('[nav-tree] ' + name + ' failed:', error)
        }
      }, [])
      const pin = React.useCallback((sessionId) => { callSessionAction('pinSession', pinSession, sessionId) }, [callSessionAction, pinSession])
      const unpin = React.useCallback((sessionId) => { callSessionAction('unpinSession', unpinSession, sessionId) }, [callSessionAction, unpinSession])
      const archive = React.useCallback((sessionId) => {
        setMenu(null)
        callSessionAction('archiveSession', archiveSession, sessionId)
      }, [callSessionAction, archiveSession])

      /**
       * 复制会话 ID（原生菜单项 `menu.sessionId`，文案逐字一致）。走浏览器剪贴板：官方座位
       * 契约的示例就是 `navigator.clipboard.writeText`（`contract/slots.ts:198`），而
       * `uiWorkspace` 服务合同里并没有 `copySessionId`。拿不到剪贴板/失败一律如实报失败。
       */
      const copyId = React.useCallback((sessionId) => {
        setMenu(null)
        const report = (ok) => { setToast(ok === true ? TEXT.idCopied : TEXT.idCopyFailed) }
        const clipboard = typeof navigator === 'object' && navigator !== null ? navigator.clipboard : undefined
        if (clipboard === undefined || clipboard === null || typeof clipboard.writeText !== 'function') {
          report(false)
          return
        }
        try {
          Promise.resolve(clipboard.writeText(String(sessionId))).then(() => { report(true) }, () => { report(false) })
        } catch (error) {
          report(false)
        }
      }, [])

      // 提示 1.6 秒后自清；带动作按钮的那种（撤销）给足 6 秒。
      // `unref` 让测试进程不被这个定时器拖住（浏览器里没有该方法，无影响）。
      React.useEffect(() => {
        if (toast === null) return undefined
        const action = toast.action === undefined || toast.action === null ? undefined : toast.action
        const timer = setTimeout(() => { setToast(null) }, action === undefined ? 1600 : 6000)
        if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
        return () => { clearTimeout(timer) }
      }, [toast])
      /** 三点菜单锚在鼠标位置（原生那颗菜单被接管带走，这里是自搭的最小菜单）。 */
      const openMenu = React.useCallback((sessionId, event) => {
        const x = event !== undefined && typeof event.clientX === 'number' ? event.clientX : 120
        const y = event !== undefined && typeof event.clientY === 'number' ? event.clientY : 120
        setMenu({ sessionId, x: Math.max(8, x - 148), y: Math.max(8, y - 6) })
      }, [])

      // 一次性取回 Host 侧视图状态；卸载即取消，避免对着已卸载组件 setState。
      React.useEffect(() => {
        let cancelled = false
        void loadViewState().then((saved) => {
          if (cancelled) return
          if (saved !== undefined) {
            setView(saved.view)
            setCollapsed(saved.collapsed)
            setMarks(saved.marks)
            setGroups(saved.nodes)
            setPlacements(saved.placements)
            setOverrides(saved.overrides)
            setDerive(saved.derive)
            lastSaved.current = viewStateJson(saved.view, saved.collapsed, saved.marks, saved.nodes, saved.placements, saved.overrides, saved.derive)
          } else {
            // 没有记录（或 Host 路由不可用）：默认值就是当前状态，不必写回。
            lastSaved.current = viewStateJson('tree', {}, {}, [], {}, {}, { enabled: true, only: [] })
          }
          setRestored(true)
        })
        return () => { cancelled = true }
      }, [])

      // 视图/折叠/已展开/分组/归属/推导开关任一处变化 → 去抖写回；与上次写回同值则跳过。
      React.useEffect(() => {
        if (!restored) return undefined
        const json = viewStateJson(view, collapsed, marks, groups, placements, overrides, derive)
        if (json === lastSaved.current) return undefined
        const timer = setTimeout(() => {
          lastSaved.current = json
          void saveViewState(JSON.parse(json))
        }, SAVE_DEBOUNCE_MS)
        return () => { clearTimeout(timer) }
      }, [restored, view, collapsed, marks, groups, placements, overrides, derive])

      if (wide === false) {
        return h('div', { className: 'dnt-rail' },
          h('style', { key: 'css' }, CSS),
          h('button', {
            type: 'button', title: TEXT.section,
            onClick: () => { expandSidebar() },
          }, '≡'),
        )
      }

      // 视图函数需要的全部动作与交互态，打成一份传下去（位置参数已经过载了）。
      const ui = {
        // 搜索时强制展开（§7.4「自动展开祖先链」）：把折叠表换成空表即可。
        // 片 A：非搜索态用 `effectiveCollapsed`（记录里的折叠表 − 当前路径），
        // 「置顶」区块的折叠位 `sec:pinned` 也在这一张表里，故区块折叠同样在搜索时让位。
        collapsed: query.length > 0 ? {} : effectiveCollapsed,
        editing, dragging, draggingNode, dropTarget, query, pinned, now,
        currentId, open, startSession, renderSlot,
        // 第九轮（§7.15）：顶部三块的副本行点一下就带焦点回原位置（展开 ＋ 抬水位 ＋ 滚动）。
        locate: locateSession, locateId: locate === null ? undefined : locate.sessionId, captureLocated,
        toggle, reveal, watermarkOf, addGroup, beginRename, cancelRename, setDraft, commitRename,
        removeGroup, place, beginDrag, beginNodeDrag, moveNode, endDrag, setDropTarget,
        restoreAuto,
        // §6 手动选色：取色板开合 ＋ 写入 `color`。
        colorPicker, toggleColorPicker, setGroupColor,
        // 第三轮：分组 ↔ 工作区绑定（弹框状态、选中即绑、浏览文件夹、分组 + 建会话）。
        binder, binderQuery, binderBusy, setBinderQuery,
        chooseBinding, browseForBinder, closeBinder, bindWorkspace, startGroupSession,
        // §7.1 的推导设置与「仅此分支」入口（v5 `derive.only`）。
        derive, toggleDeriveBranch,
        // 会话行内动作（原生 WC 的置顶/归档/菜单随接管下线，这里由注入面重新接上）。
        pin, unpin, archive, openMenu, copyId,
        // 第十轮：节点行尾 📂（打开工作区文件夹）。
        openFolder: openWorkspaceFolder,
        // 会话重命名（行内输入框）与删除分组的两步确认＋撤销。
        sessionEdit, beginSessionRename, cancelSessionRename, setSessionDraft, commitSessionRename,
        confirmRemove, askRemove, cancelRemove,
      }
      const body = view === 'tree' ? TreeView(model, ui) : FlatView(model, ui)
      const menuPinned = menu !== null && pinned.has(menu.sessionId)

      return h('div', { className: 'dnt-root', 'data-dnt-dark': themeFlag() },
        h('style', { key: 'css' }, CSS),
        h('div', { className: 'dnt-head', key: 'head' },
          h('h2', { className: 'dnt-head-title' }, TEXT.section),
          h('div', { className: 'dnt-head-right' },
            h('div', { className: 'dnt-switch', role: 'group', 'aria-label': TEXT.section },
              h('button', {
                type: 'button', className: view === 'tree' ? 'is-on' : '',
                'aria-pressed': view === 'tree', onClick: () => { setView('tree') },
              }, TEXT.tree),
              h('button', {
                type: 'button', className: view === 'flat' ? 'is-on' : '',
                'aria-pressed': view === 'flat', onClick: () => { setView('flat') },
              }, TEXT.flat),
            ),
            // §7.1 的推导开关（v5 `derive`）：一枚按钮，`is-on` = 推导开着；名单非空时
            // label 追加 `·N`（`only` 的条目数），标题随之说明「只对 N 个分支开启」。
            // 放在树/平铺开关**之后**：`.dnt-switch` 的第一个仍是视图开关，
            // `verify-client.mjs` 的 `switchTo` 按「第一个 dnt-switch」取按钮。
            h('div', { className: 'dnt-switch', role: 'group', 'aria-label': TEXT.derive },
              h('button', {
                type: 'button',
                className: 'dnt-derive' + (derive.enabled === true ? ' is-on' : ''),
                'aria-pressed': derive.enabled === true,
                title: derive.enabled !== true
                  ? TEXT.deriveOff
                  : (derive.only.length > 0 ? format(TEXT.deriveLimited, derive.only.length) : TEXT.deriveOn),
                // 只翻 `enabled`，**名单原样保留**（关掉只是暂停推导，再打开原样恢复）。
                onClick: () => { setDerive(current => ({ enabled: current.enabled !== true, only: current.only })) },
              }, derive.only.length > 0
                ? TEXT.derive + '·' + derive.only.length
                : TEXT.derive),
            ),
            // P1-a 收尾补齐：接管后 WC 不再渲染，原生的「添加工作区」入口随之下线，
            // 这里用注入面给的动作把它补回来（选目录 → 建工作区）。
            h('button', {
              type: 'button', className: 'dnt-add',
              title: TEXT.addWorkspace, 'aria-label': TEXT.addWorkspace,
              onClick: () => { addWorkspace() },
            }, '+'),
          ),
        ),
        // 原型头部第二行：搜索框（§7.4）＋「＋组」（根级新建分组）。
        h('div', { className: 'dnt-search', key: 'search' },
          h('input', {
            className: 'dnt-search-input',
            type: 'search',
            value: query,
            placeholder: TEXT.search,
            'aria-label': TEXT.search,
            spellCheck: false,
            onChange: (event) => { setQuery(event.target.value) },
            onKeyDown: (event) => { if (event.key === 'Escape') { setQuery('') } },
          }),
          h('button', {
            type: 'button', className: 'dnt-add',
            title: TEXT.newGroup, 'aria-label': TEXT.newGroup,
            onClick: () => { addGroup(undefined) },
          }, '＋'),
        ),
        h('div', {
          className: 'dnt-scroll', key: 'scroll',
          ref: scroller !== undefined ? scroller.bindScrollerRef : undefined,
        }, body),
        // 三点菜单：全屏透明层接「点外部即关」，菜单本体锚在被点的那颗按钮附近。
        menu === null ? null : h('div', {
          className: 'dnt-menu-layer', key: 'menu-layer',
          onClick: () => { setMenu(null) },
        },
          h('div', {
            className: 'dnt-menu', role: 'menu',
            style: { left: menu.x + 'px', top: menu.y + 'px' },
            onClick: (event) => { if (typeof event.stopPropagation === 'function') event.stopPropagation() },
          },
            menuItem('open', TEXT.open, ICON.chat(), () => { open(menu.sessionId); setMenu(null) }),
            menuItem(menuPinned ? 'unpin' : 'pin', menuPinned ? TEXT.unpin : TEXT.pin, ICON.pin(),
              () => { if (menuPinned) unpin(menu.sessionId); else pin(menu.sessionId); setMenu(null) }),
            // 顺序对齐原生菜单（`context-menus.tsx` 的优先级：pin 100 → rename 200 → copy 450 → archive 600）。
            menuItem('rename', TEXT.rename, ICON.rename(), () => {
              const session = (list.byId || {})[menu.sessionId]
              setMenu(null)
              beginSessionRename(session)
            }),
            menuItem('copy', TEXT.copyId, ICON.copy(), () => { copyId(menu.sessionId) }),
            menuItem('archive', TEXT.archive, ICON.archive(), () => { archive(menu.sessionId) }),
          ),
        ),
        // 第三轮：分组 ↔ 工作区绑定弹框（关着时返回 null）。
        BinderDialog(model, ui),
        // 一次性提示（复制结果 / 删除分组后的撤销），与原生 toast 同口径。
        toast === null ? null : h('div', { className: 'dnt-toast', key: 'toast', role: 'status' },
          h('span', { key: 'text' }, toast.text === undefined ? toast : toast.text),
          toast.action === undefined || toast.action === null
            ? null
            : h('button', {
              key: 'act', type: 'button', className: 'dnt-toast-act',
              onClick: () => { toast.action.run() },
            }, toast.action.label),
        ),
      )
    }

    function apply(ctx) {
      /**
       * 第十一轮（多语言）：注册本插件的 8 语词典（owned effect），并把文案代理绑到
       * locale 服务。注册会推进 locale revision ⇒ 已挂载的座位立刻重渲染并读到新语言；
       * 服务缺席时保持 `zh` 兜底，界面不退化（§8 降级口径）。
       */
      if (ctx.locale !== undefined && typeof ctx.locale.register === 'function') {
        const registerDictionaries = () => ctx.locale.register(NS, DICT)
        if (typeof ctx.effect === 'function') ctx.effect(registerDictionaries, 'nav-tree: dictionaries')
        else registerDictionaries()
        const bound = ctx.locale.bind(NS)
        if (typeof bound === 'function') translate = bound
      }
      /**
       * 第十轮（§7.16）：Host 的原生桌面面（可能缺）。第十一轮修成「面持有器」：
       * 取面推迟到**每次点击现读**（＋ `ctx.inject(['remote.desktopFiles'])` 回填兜底），
       * 插件先于命名空间服务挂载也不会永久落空。行内 📂 只发请求 —— 与 §8 的降级口径一致：
       * 服务不在也能用整棵树，只是打开文件夹点了给提示。
       */
      const desktop = desktopFilesFace(ctx)
      /**
       * 「添加工作区」：选目录 → 交给 Workspace Controller 建工作区。
       * 只建不自动打开（原生那一步是否顺带开会话未核实，这里选择保守行为）。
       * 两条异步路径各自兜异常，绝不因为一次失败把整个座位搞崩。
       */
      const addWorkspace = async () => {
        let path
        try {
          path = await ctx.uiWorkspace.pickDirectory()
        } catch (error) {
          console.warn(TEXT.addFailed, error)
          return
        }
        if (typeof path !== 'string' || path.length === 0) return
        try {
          await ctx.workspaces.create({ path })
        } catch (error) {
          console.warn(TEXT.addFailed, error)
        }
      }

      /**
       * 重命名工作区：走 Workspace Controller，改的是 DSH 注册表里的标题（真持久化）。
       * 服务缺失或失败时只告警，绝不因为一次改名把座位搞崩。
       */
      const renameWorkspace = (workspaceId, title) => {
        if (ctx.workspaces === undefined || typeof ctx.workspaces.rename !== 'function') {
          console.warn(TEXT.renameFailed, 'ctx.workspaces.rename unavailable')
          return
        }
        try {
          const result = ctx.workspaces.rename(workspaceId, title)
          if (result !== undefined && result !== null && typeof result.catch === 'function') {
            result.catch((error) => { console.warn(TEXT.renameFailed, error) })
          }
        } catch (error) {
          console.warn(TEXT.renameFailed, error)
        }
      }

      /**
       * 会话重命名：与原生 WC 同一条链路 —— `sessions.using(id, {source}, ref =>
       * ref.binding.session.rename(title))`（原生 `index.ts:210-218` 逐行同义）。
       * `using` 在回调结算后自动释放引用；返回 `false` 表示没改成（调用方据此提示失败），
       * **绝不抛到渲染路径上**：一次改名失败不该把整棵树带崩。
       */
      const renameSession = (sessionId, title) => {
        if (ctx.sessions === undefined || typeof ctx.sessions.using !== 'function') {
          console.warn(TEXT.sessionRenameFailed, 'ctx.sessions.using unavailable')
          return Promise.resolve(false)
        }
        try {
          return Promise.resolve(ctx.sessions.using(
            sessionId,
            { source: 'workspaceOperation' },
            reference => reference.binding.session.rename(title),
          )).then((result) => {
            if (result !== undefined && result !== null && result.ok === false) {
              console.warn(TEXT.sessionRenameFailed, result.error)
              return false
            }
            return true
          }, (error) => {
            console.warn(TEXT.sessionRenameFailed, error)
            return false
          })
        } catch (error) {
          console.warn(TEXT.sessionRenameFailed, error)
          return Promise.resolve(false)
        }
      }

      /**
       * 行内子座位（leading / trailing / 行动作按钮）。子座位由**声明它的 entry**
       * 授权 `renderSlot`；这三个原本是 WC 的 entry 声明的，而文档写明「声明已被
       * 别处拥有的 child 会在插件激活期失败」。所以先带 children 试一次，被拒就
       * 回落成不带 children 的注册 —— 回落只损失行内按钮（archive/pin 等），
       * 树本身照常工作。
       */
      const CHILDREN = {
        'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
        'sidebar.session.row.trailing': { kind: 'list', scope: 'root' },
        'sidebar.workspaces.session.row.action': { kind: 'list', scope: 'root' },
      }

      const registration = () => {
        const options = {
          name: 'sidebar.workspaces',
          // 第十一轮：声明文案命名空间 ⇒ 框架注入 `t` 并在语言切换时重渲染本座位。
          locale: NS,
          // P1-a 复核实证（2026-12-09，inspect 实测）：single 座位 priority **数值越小越赢**，
          // WC 是 0；**不给 priority（同为 0）时本插件根本不落地** —— 登记表里连 inactive
          // 的影子都没有，页面看到的仍是原生导航。必须显式更小才能接管，故固定 -1。
          priority: -1,
          inject: () => ({
            open: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
            addWorkspace: () => { void addWorkspace() },
            // 节点级「新建会话」：在该工作区里起一个新会话（与原生 + 行为一致）。
            startSession: (workspaceId) => { ctx.uiWorkspace.startSession(workspaceId) },
            // 工作区节点改名：真改注册表（`ctx.workspaces.rename`），不是改我们的记录。
            renameWorkspace,
            // 会话行改名：走 sessions 服务的 retain/rename 链路（与原生 WC 同一条），失败返回 false。
            renameSession,
            // 会话行内动作：全部走 Workspace Controller 的客户端服务
            // （原生 WC 在 index.ts:222-226 / 250 调的就是这四个），失败只告警。
            archiveSession: (sessionId) => { ctx.uiWorkspace.archiveSession(sessionId) },
            pinSession: (sessionId) => { ctx.uiWorkspace.pinSession(sessionId) },
            unpinSession: (sessionId) => { ctx.uiWorkspace.unpinSession(sessionId) },
            // 第三轮：分组 ↔ 工作区绑定。`pickDirectory` 是 Host 原生选择器；
            // `createWorkspace` 登记一个目录（同路径幂等，返回 WorkspaceView）；
            // `createGroupSession` 在该工作区建会话并**返回 SessionId**，调用方据此写 placement。
            pickDirectory: () => ctx.uiWorkspace.pickDirectory(),
            createWorkspace: (path) => ctx.workspaces.create({ path }),
            createGroupSession: (workspaceId) => ctx.sessions.create({ workspaceId }),
            // 第十轮：行尾 📂「打开工作区文件夹」。走 Host 的原生桌面面
            //（`desktopFiles.open`），不可用/失败都如实返回回执，由行内 toast 分文案。
            openFolder: (path) => requestOpenFolder(desktop.resolve(), path),
          }),
        }
        try {
          return ctx.slots.register({ ...options, children: CHILDREN }, NavTreeBrowser)
        } catch (error) {
          console.warn('[nav-tree] session row child seats were refused; falling back to a registration without children:', error)
          return ctx.slots.register(options, NavTreeBrowser)
        }
      }
      try {
        ctx.slots.inject('sidebar.workspaces', registration)
      } catch (error) {
        // DESIGN.md §5: a contract mismatch never leaves a half-taken seat.
        console.warn(TEXT.takeoverFailed, error)
      }
    }

    return {
      name: '@saxonzeng/dsh-nav-tree',
      // `sessions` 是会话行改名的依赖（`sessions.using(...).session.rename()`）；它在
      // 客户端是常驻服务（原生 WC 用同一份），缺失时插件不激活而不是半死不活。
      // `locale` 是第十一轮多语言的硬依赖（DSH Web 端常驻的客户端 locale 服务）。
      inject: ['slots', 'uiWorkspace', 'workspaces', 'sessions', 'locale'],
      apply,
    }
  },
})
