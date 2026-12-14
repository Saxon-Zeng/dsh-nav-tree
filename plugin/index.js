/**
 * Host half of @saxonzeng/dsh-nav-tree.
 *
 * Owns exactly one thing: the tree's own state — view mode, collapsed nodes,
 * reveal watermarks, the user-made groups (`nodes`) and the session→node
 * `placements` (docs/DESIGN.md §6) — kept in a `storageDomain` record so it
 * survives a page reload, a DSH restart and a plugin re-enable. The Client half
 * reaches it over the authenticated same-origin browser channel, the proven
 * pattern for shipped UI plugins (`connection.fetch.register`; a raw
 * `webServer.register` route would sit outside browser authentication).
 *
 * The stored record is **version 6** (v5 = branch-scoped `derive`, v6 = the optional
 * per-group `workspaceId`): `parse` normalizes any older record into the current shape —
 * a v1 record (view/collapsed/revealed only) opens with empty `nodes`/`placements`,
 * a v3 record (no `derive`) opens with derivation on, and a v5 record opens with
 * unbound groups, which is how those groups behaved before binding existed.
 * `parse` rebuilds the object from known keys only, so a record
 * written by a *newer* release reads without throwing and simply loses what this
 * version does not know (§8 降级矩阵). The domain version stays 1 on purpose: the
 * medium still declares the same one-table `per-record` layout, and only the records
 * inside it changed shape — that is handled record-by-record here instead of by a
 * medium upgrade whose semantics this plugin has not verified.
 *
 * Nothing about Workspaces or Sessions is stored here — those stay in DSH's own
 * registry, so disabling this plugin loses only presentation state.
 *
 * Two facts this file depends on, both verified against the running installation:
 * `ctx.storageDomain.open(spec)` accepts a structural spec whose table schemas
 * only need `parse()`, and a locally linked plugin cannot resolve bare DSH package
 * specifiers (hence the hand-rolled schema below rather than `defineDomain`/`zod`).
 */
export const name = 'nav-tree'

/** Storage must exist before we mount; the browser channel stays optional. */
export const inject = ['storageDomain']

/** Domain identity must satisfy the medium's grammar `[a-z][a-z0-9_]*`. */
const DOMAIN_NAME = 'nav_tree'
const DOMAIN_VERSION = 1
const TABLE = 'state'
/** One record: the whole view state of the single sidebar surface. */
const RECORD_KEY = 'sidebar'
const API_PREFIX = '/api/nav-tree'
const BODY_LIMIT = 64 * 1024
/** Wire form of "this node was fully revealed" (`JSON.stringify(Infinity)` is null). */
const REVEAL_ALL = -1
const REVEAL_MAX = 1000
const VIEWS = ['tree', 'flat']
/**
 * 色标白名单（DESIGN §6 `nodes[].color`），与客户端 `client.js` 的 `COLORS`
 * 逐项同名同序。手动选色只认这五档；非法值一律落成 `undefined`（= 回到自动轮转），
 * 绝不把脏色写进记录 —— 与 `groupList` 丢弃坏条目的既有口径一致。
 */
const COLORS = ['violet', 'cyan', 'amber', 'emerald', 'rose']
/** Record shape this Host half writes; older records are migrated on read. */
const RECORD_VERSION = 6
/** Node ids the Client derives itself; a persisted group may never claim them. */
const INBOX_ID = '__inbox__'
const WORKSPACE_PREFIX = 'ws:'
const MAX_GROUPS = 500
const MAX_PLACEMENTS = 10000
const MAX_ORDER = 1000000
const MAX_ID = 200
const MAX_TITLE = 120
/** §6 `derive.only` 的名单上限（客户端同值，两边都按到达序保留、多余丢弃）。 */
const MAX_DERIVE_ONLY = 200

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A non-empty string id, bounded so a hand-edited record cannot bloat the store. */
function idOf(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID ? value : undefined
}

function titleOf(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_TITLE ? trimmed : undefined
}

/** §6 `nodes[].color`：白名单外的任何值都当作「没设过色」（`undefined`）。 */
function colorOf(value) {
  return typeof value === 'string' && COLORS.includes(value) ? value : undefined
}

/** Ordinal inside one parent; anything unusable falls back to the arrival index. */
function orderOf(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_ORDER ? value : fallback
}

/** `{nodeId: true}` — anything that is not `true` is dropped rather than stored. */
function booleanMap(value) {
  if (!isPlainObject(value)) return {}
  const out = {}
  for (const [key, flag] of Object.entries(value)) {
    if (flag === true && key.length > 0 && key.length <= 200) out[key] = true
  }
  return out
}

/** `{nodeId: watermark}`, with `REVEAL_ALL` meaning "show every Session". */
function revealMap(value) {
  if (!isPlainObject(value)) return {}
  const out = {}
  for (const [key, mark] of Object.entries(value)) {
    if (!Number.isInteger(mark) || mark < REVEAL_ALL || mark > REVEAL_MAX) continue
    if (key.length === 0 || key.length > 200) continue
    out[key] = mark
  }
  return out
}

/**
 * `derive.only`（v5）：分支粒度的白名单。只收 `ws:` 前缀的字符串 id 与已出现过的项，
 * 重复丢弃、超出上限截断 —— 与 `groupList` / `placementMap` 同口径：脏值一律丢，
 * 不抛错、不猜意图。**不排序**：到达序即用户点选的先后，客户端写回时自会规范成稳定序。
 */
function wsIdList(value) {
  if (!Array.isArray(value)) return []
  const kept = []
  const seen = new Set()
  for (const entry of value) {
    if (kept.length >= MAX_DERIVE_ONLY) break
    const id = idOf(entry)
    if (id === undefined || !id.startsWith(WORKSPACE_PREFIX) || seen.has(id)) continue
    seen.add(id)
    kept.push(id)
  }
  return kept
}

/**
 * §7.1 的目录推导设置（DESIGN §6 `derive`）：v5 起从布尔升为 `{enabled, only}`，
 * 于是既能整体关掉、又能只对指定工作区分支开。**迁移口径**：v4 及以前的布尔值
 * 读成 `{ enabled: <该布尔>, only: [] }`（不限分支）；缺省与任何非 `false` 的怪值
 * 都按「开着」处理（不猜用户意图，与原 `value.derive !== false` 逐字一致）。
 */
function deriveSetting(value) {
  if (isPlainObject(value)) return { enabled: value.enabled !== false, only: wsIdList(value.only) }
  return { enabled: value !== false, only: [] }
}

/**
 * Virtual group nodes (DESIGN.md §6). Only `group`-type nodes are persisted:
 * workspace nodes come from DSH's own Workspace registry and 「未归类」is derived,
 * so this Host half never stores either of them. Bad entries are dropped; a
 * `parentId` that points at a missing node (or at a cycle) is detached to the
 * root instead of failing the whole record.
 */
function groupList(value) {
  if (!Array.isArray(value)) return []
  const kept = []
  const seen = new Set()
  for (const entry of value) {
    if (kept.length >= MAX_GROUPS) break
    if (!isPlainObject(entry)) continue
    const id = idOf(entry.id)
    const title = titleOf(entry.title)
    if (id === undefined || title === undefined || seen.has(id)) continue
    if (id === INBOX_ID || id.startsWith(WORKSPACE_PREFIX)) continue
    seen.add(id)
    const node = { id, title, parentId: idOf(entry.parentId) ?? null, order: orderOf(entry.order, kept.length) }
    // §6 的可选 `color`：手动选色必须**原样往返**（缺省不写键，非法即不写键），
    // 否则「选好的色刷新就丢」。老记录没有这个键，读出来照旧是自动轮转。
    const color = colorOf(entry.color)
    if (color !== undefined) node.color = color
    // §6 的可选 `workspaceId`（v6）：分组绑定的 DSH 工作区（第三轮）。
    // 只校验形状，**不校验它此刻是否还注册着** —— 工作区临时删掉再建回来时绑定自愈；
    // 真失效由客户端读成 `boundMissing`，不会因为一条失效绑定把分组卡死。
    const workspaceId = idOf(entry.workspaceId)
    if (workspaceId !== undefined) node.workspaceId = workspaceId
    kept.push(node)
  }
  const ids = new Set(kept.map(node => node.id))
  for (const node of kept) {
    const parentId = node.parentId
    if (parentId === null) continue
    // A group may hang under another group or under a Client-derived workspace node.
    if (!ids.has(parentId) && !parentId.startsWith(WORKSPACE_PREFIX)) { node.parentId = null; continue }
    const walked = new Set([node.id])
    let cursor = parentId
    while (cursor !== null && ids.has(cursor)) {
      if (walked.has(cursor)) { node.parentId = null; break }
      walked.add(cursor)
      cursor = kept.find(candidate => candidate.id === cursor)?.parentId ?? null
    }
  }
  return kept
}

/**
 * `{sessionId: {nodeId, order}}` — the single home of a Session (DESIGN.md §6:
 * 「主归属唯一」is a property of the shape, one value per Session). A placement
 * pointing at 「未归类」is dropped: being in the inbox *is* the absence of a
 * placement (§7.2), one fact in one place.
 */
function placementMap(value) {
  if (!isPlainObject(value)) return {}
  const out = {}
  let count = 0
  for (const [sessionId, entry] of Object.entries(value)) {
    if (count >= MAX_PLACEMENTS) break
    if (idOf(sessionId) === undefined || !isPlainObject(entry)) continue
    const nodeId = idOf(entry.nodeId)
    if (nodeId === undefined || nodeId === INBOX_ID) continue
    out[sessionId] = { nodeId, order: orderOf(entry.order, 0) }
    count += 1
  }
  return out
}

/**
 * `{workspaceId: nodeId}` — DESIGN.md §6 的 `wsOverride`（工作区节点的**显示父**，
 * 只影响呈现，不动磁盘目录、不改 DSH 工作区注册表）。值指向「未归类」= 没有覆盖
 * （一个事实只存一处，与 `placements` 同口径）；自指条目丢弃。环由客户端 `buildModel`
 * 兜底（Host 侧只认字符串，无法判断两个键是否互为父子），故这里不做出环检查。
 */
function overrideMap(value) {
  if (!isPlainObject(value)) return {}
  const out = {}
  let count = 0
  for (const [workspaceId, nodeId] of Object.entries(value)) {
    if (count >= MAX_PLACEMENTS) break
    if (idOf(workspaceId) === undefined) continue
    const target = idOf(nodeId)
    if (target === undefined || target === INBOX_ID) continue
    if (target === WORKSPACE_PREFIX + workspaceId) continue
    out[workspaceId] = target
    count += 1
  }
  return out
}

/**
 * Zero-dependency record schema. `storageDomain` validates every stored record
 * through `valueSchema.parse`, so this object is all the spec needs; it also
 * normalizes unknown or hand-edited documents instead of failing the open.
 *
 * **Migration.** This is where an older record becomes a v4 record: `nodes`,
 * `placements` and `wsOverride` default to empty (so a v1 record opens ungrouped)
 * and `derive` defaults to `true` (so a v3 record keeps mounting workspaces by
 * directory exactly as it did when derivation was always on). `apply()` writes the
 * migrated record back once, so the store never keeps two shapes at rest.
 *
 * **Unknown keys.** Only the keys below are read, so a record written by a newer
 * release parses fine and silently loses the fields this version does not know —
 * that is the downgrade path DESIGN §8 asks for.
 */
const StateSchema = {
  parse(value) {
    if (!isPlainObject(value)) throw new Error('nav-tree state 必须是对象')
    return {
      version: RECORD_VERSION,
      view: VIEWS.includes(value.view) ? value.view : 'tree',
      collapsed: booleanMap(value.collapsed),
      revealed: revealMap(value.revealed),
      nodes: groupList(value.nodes),
      placements: placementMap(value.placements),
      wsOverride: overrideMap(value.wsOverride),
      // §7.1 的推导开关：v5 起是 `{ enabled, only }`。缺省（含 v1–v3 无此键、v4 的布尔）
      // 按「开着、不限分支」读 —— 那正是老记录当年的行为；非布尔非对象的怪值同样按开处理。
      derive: deriveSetting(value.derive),
    }
  },
  safeParse(value) {
    try {
      return { success: true, data: StateSchema.parse(value) }
    } catch (error) {
      return { success: false, error }
    }
  },
}

export function defineNavTreeDomain() {
  return {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    layout: 'per-record',
    tables: { [TABLE]: { valueSchema: StateSchema } },
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function readBody(request) {
  const text = await request.text()
  if (text.length > BODY_LIMIT) throw new Error('请求体过大')
  if (text.trim().length === 0) return {}
  const parsed = JSON.parse(text)
  if (!isPlainObject(parsed)) throw new Error('请求体必须是对象')
  return parsed
}

/**
 * `GET` returns the stored state (or `null` before the first write); `PUT`
 * validates and stores a replacement. A bad body is a 400 and never a throw that
 * could take down the carrier.
 */
export function createNavTreeRouteHandler(read, write) {
  return async function handle(request) {
    try {
      if (request.method === 'GET') return json({ ok: true, state: read() ?? null })
      const body = await readBody(request)
      const state = StateSchema.parse(body.state)
      await write(state)
      return json({ ok: true, state })
    } catch (error) {
      return json({ ok: false, message: String((error && error.message) || error) }, 400)
    }
  }
}

/** Register the one state route on the authenticated browser channel. */
export function registerNavTreeRoutes(ctx, read, write) {
  const disposers = []
  let stopped = false

  function disposeAll() {
    for (const dispose of disposers.splice(0)) {
      Promise.resolve()
        .then(() => dispose())
        .catch(() => {
          // The channel may already be gone during unload.
        })
    }
  }

  ctx.inject(['connection'], (injected) => {
    if (stopped) return
    const connection = injected.get('connection')
    const register = connection && connection.fetch ? connection.fetch.register : undefined
    if (typeof register !== 'function') {
      // Without a browser channel there is nothing to serve; the tree still renders.
      if (ctx.logger && typeof ctx.logger.warn === 'function') {
        ctx.logger.warn('dsh-nav-tree: connection.fetch.register 不可用，视图状态不落盘')
      }
      return
    }
    disposers.push(register.call(connection.fetch, {
      path: `${API_PREFIX}/state`,
      methods: ['GET', 'PUT'],
      requestBody: 'buffered',
      fetch: createNavTreeRouteHandler(read, write),
    }))
    return disposeAll
  })

  return () => {
    stopped = true
    disposeAll()
  }
}

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(defineNavTreeDomain())
  const table = domain.table(TABLE)
  const read = () => table.get(RECORD_KEY)
  const write = async (state) => {
    await table.put(RECORD_KEY, state)
    return state
  }

  // Older-record migration, once, at open: `parse` is tolerant, so a v1/v3 record
  // becomes the current shape instead of being rejected or silently reshaped on
  // every read. Only ever touches a record that already exists.
  const stored = read()
  const migrated = stored === undefined || stored?.version === RECORD_VERSION ? undefined : StateSchema.parse(stored)
  if (migrated !== undefined) await write(migrated)

  const disposeRoutes = registerNavTreeRoutes(ctx, read, write)

  ctx.effect(() => () => {
    disposeRoutes()
    return domain.close()
  }, 'nav-tree: close the storage domain')

  if (ctx.logger && typeof ctx.logger.info === 'function') {
    ctx.logger.info(`dsh-nav-tree: storage domain '${DOMAIN_NAME}' opened (${stored === undefined ? 'no state yet' : 'state restored'})`)
    if (migrated !== undefined) {
      ctx.logger.info(`dsh-nav-tree: state migrated v${stored?.version ?? 0} → v${RECORD_VERSION} (nodes=${migrated.nodes.length}, placements=${Object.keys(migrated.placements).length}, derive=${migrated.derive.enabled ? 'on' : 'off'}/only=${migrated.derive.only.length})`)
    }
  }
}
