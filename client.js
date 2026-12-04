// dsh-sidechat Client half: selection menu, draft tab, native child conversation,
// and backhaul toolbar. Plain React.createElement; no build step.
window.__ModuleLoader__.load({
  id: '@local/dsh-sidechat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState } = React

    const drafts = new Map()
    const childParents = new Map()
    const childTitles = new Map()
    const skipCloseConfirm = new Set()
    const pendingDrafts = new Map()
    const draftListeners = new Set()
    const DRAFTS_KEY = 'dsh-sidechat:drafts:' + window.location.origin
    const PENDING_KEY = 'dsh-sidechat:pending:' + window.location.origin
    const TITLES_KEY = 'dsh-sidechat:titles:' + window.location.origin
    try {
      const storedTitles = JSON.parse(window.localStorage.getItem(TITLES_KEY) ?? '[]')
      if (Array.isArray(storedTitles)) {
        for (const item of storedTitles) {
          if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') childTitles.set(item[0], item[1])
        }
      }
    } catch {}
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(DRAFTS_KEY) ?? '[]')
      if (Array.isArray(stored)) {
        for (const item of stored) {
          if (item?.kind === 'draft' && typeof item.sidechatId === 'string') drafts.set(item.sidechatId, item)
        }
      }
    } catch {}
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) ?? '[]')
      if (Array.isArray(stored)) {
        for (const entry of stored) {
          if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') pendingDrafts.set(entry[0], entry[1])
        }
      }
    } catch {}
    function persistDrafts() {
      try { window.sessionStorage.setItem(DRAFTS_KEY, JSON.stringify([...drafts.values()])) } catch {}
    }
    function persistChildTitles() {
      try { window.localStorage.setItem(TITLES_KEY, JSON.stringify([...childTitles.entries()])) } catch {}
    }
    function persistPending() {
      try { window.sessionStorage.setItem(PENDING_KEY, JSON.stringify([...pendingDrafts.entries()])) } catch {}
    }
    let currentCtx = null

    const uuid = () => crypto.randomUUID()
    const deliveryId = (sidechatId, text) => {
      let hash = 2166136261
      const input = sidechatId + '\u0000' + text
      for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index)
        hash = Math.imul(hash, 16777619)
      }
      return 'sel-' + (hash >>> 0).toString(16)
    }

    const styles = {
      menu: {
        display: 'flex', alignItems: 'center', padding: 4, borderRadius: 10,
        background: '#3a3a3a', border: '1px solid rgba(255,255,255,.14)',
        boxShadow: '0 8px 24px rgba(0,0,0,.28)',
        maxWidth: 360, flexWrap: 'nowrap',
      },
      menuButton: {
        border: 0, borderRadius: 7, padding: '6px 10px', cursor: 'pointer',
        background: 'transparent', color: '#f5f5f5',
        fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap',
      },
      menuDivider: { width: 1, height: 18, flex: 'none', background: 'rgba(255,255,255,.2)' },
      tab: {
        display: 'flex', flexDirection: 'column', width: '100%', height: '100%',
        minWidth: 0, minHeight: 0, overflow: 'hidden', position: 'relative',
      },
      toolbar: {
        display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, #d8d4ca)',
        color: 'var(--dsw-alias-label-secondary, #6b6b66)', fontSize: 12,
      },
      toolbarButton: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 7,
        padding: '4px 8px', cursor: 'pointer', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1d1d1b)', fontSize: 12,
      },
      conversation: {
        position: 'relative', flex: 1, width: '100%', minWidth: 0, minHeight: 0,
        overflow: 'hidden',
      },
      draft: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10, height: '100%', boxSizing: 'border-box' },
      quote: {
        borderLeft: '3px solid #3b6ef6', padding: '6px 10px',
        color: '#d8d8d8', fontSize: 13,
        background: '#2f2f2f', borderRadius: 6,
        maxHeight: 80, overflow: 'auto', whiteSpace: 'pre-wrap',
      },
      textarea: {
        width: '100%', minHeight: 120, resize: 'vertical', boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 8,
        padding: 10, font: 'inherit', color: 'var(--dsw-alias-label-primary, #1d1d1b)',
        background: 'var(--dsw-alias-bg-elevated, #fff)',
      },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      select: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 7,
        padding: '5px 8px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #1d1d1b)',
      },
      send: {
        border: 0, borderRadius: 8, padding: '7px 14px', cursor: 'pointer',
        background: '#3b6ef6', color: '#fff', fontSize: 13, fontWeight: 600,
      },
      plusButton: {
        width: 28, height: 28, flex: 'none', borderRadius: 8, cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        border: '1px solid var(--dsw-alias-border-l3)', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: 17, lineHeight: 1,
      },
      workspaceSelect: {
        maxWidth: 220, height: 22, flex: 'none', borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l3)', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: 11,
      },
      composerEntry: {
        flex: 'none', border: 0, borderRadius: 6, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: '24px',
        padding: '0 6px', cursor: 'pointer',
      },
      sendIcon: {
        width: 32, height: 32, flex: 'none', borderRadius: 8, border: 0, cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#3b6ef6', color: '#fff',
      },
      sendIconDisabled: {
        width: 32, height: 32, flex: 'none', borderRadius: 8, border: 0, cursor: 'not-allowed',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#2c2c2c', color: '#777',
      },
      modelBadge: {
        fontSize: 11, lineHeight: 1.3, color: '#b8b8b2', whiteSpace: 'nowrap',
        padding: '4px 7px', borderRadius: 6, background: '#2a2a2a',
        overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 190,
      },
      error: { color: 'var(--dsw-alias-label-danger, #ad2b2b)', fontSize: 12, whiteSpace: 'pre-wrap' },
      iconButton: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 7,
        padding: '4px 8px', cursor: 'pointer', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1d1d1b)', fontSize: 12, whiteSpace: 'nowrap',
      },
      statusLine: {
        padding: '4px 10px', fontSize: 12, whiteSpace: 'pre-wrap',
        color: 'var(--dsw-alias-label-secondary, #6b6b66)',
        borderBottom: '1px solid var(--dsw-alias-border-l2, #d8d4ca)',
      },
      guideCard: {
        display: 'flex', alignItems: 'center', gap: 14, width: '100%', maxWidth: '100%',
        minHeight: 56, padding: '14px 20px', boxSizing: 'border-box',
        borderRadius: 'var(--dsw-radius-xl, 20px)',
        border: '0.5px solid var(--dsw-alias-border-l3)',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        cursor: 'pointer', textAlign: 'left', font: 'inherit',
      },
      guideIcon: {
        display: 'flex', flex: 'none', alignItems: 'center', justifyContent: 'center',
        width: 26, height: 26, color: 'var(--dsw-alias-label-secondary)',
      },
      draftChat: {
        display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0,
        background: 'var(--dsw-alias-bg-base, #1f1f1f)',
      },
      draftBody: {
        flex: 1, minHeight: 0, overflow: 'auto', display: 'flex',
        flexDirection: 'column', justifyContent: 'flex-end', gap: 10, padding: 16,
      },
      draftEmpty: {
        margin: 'auto', color: 'var(--dsw-alias-label-tertiary, #8a8a85)',
        fontSize: 13, textAlign: 'center',
      },
      draftComposer: {
        margin: 12, padding: 10, display: 'flex', flexDirection: 'column', gap: 8,
        borderRadius: 12, border: '1px solid #3a3a3a', background: '#262626',
      },
      draftInput: {
        width: '100%', minHeight: 64, border: 0, outline: 'none', resize: 'vertical',
        background: 'transparent', color: '#f5f5f5', font: 'inherit', fontSize: 14,
        boxSizing: 'border-box',
      },
      draftFooter: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
      },
    }

    function waitForAbort(signal) {
      if (signal.aborted) return Promise.resolve()
      return new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    }

    function parseAddress(address) {
      try {
        const url = new URL(address)
        if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== 'sidechat') return undefined
        const parts = url.pathname.split('/').filter(Boolean)
        if (parts[0] === 'draft' && parts[1]) return { kind: 'draft', sidechatId: decodeURIComponent(parts[1]) }
        if (parts[0] === 'session' && parts[1]) {
          const parent = url.searchParams.get('parent')
          if (parent === null || parent === '') return undefined
          return {
            kind: 'child',
            childId: decodeURIComponent(parts[1]),
            parent,
            sidechatId: url.searchParams.get('sidechat') ?? '',
          }
        }
      } catch {}
      return undefined
    }

    function draftAddress(sidechatId) { return `dsh-resource://sidechat/draft/${encodeURIComponent(sidechatId)}` }
    function childAddress(childId, parent, sidechatId) {
      const query = new URLSearchParams({ parent, sidechat: sidechatId })
      return `dsh-resource://sidechat/session/${encodeURIComponent(childId)}?${query}`
    }

    async function rpc(method, payload) {
      if (currentCtx === null) throw new Error('侧聊尚未就绪')
      const connection = currentCtx.get('connection')
      if (connection === undefined || typeof connection?.rpc?.call !== 'function') {
        throw new Error('侧聊 Host 通道不可用')
      }
      const result = await connection.rpc.call('/sidechat', method, payload)
      if (result?.ok !== true) throw new Error(result?.error?.message ?? '侧聊请求失败')
      return result.value
    }

    function openDraft(sourceSessionId, quote, mode) {
      const sidechatId = uuid()
      const seqKey = 'dsh-sidechat:seq:' + window.location.origin + ':' + sourceSessionId
      let seq = 1
      try {
        seq = Number(window.localStorage.getItem(seqKey) ?? '0') + 1
        window.localStorage.setItem(seqKey, String(seq))
      } catch {}
      const title = '侧边聊天 ' + seq
      drafts.set(sidechatId, {
        kind: 'draft', sidechatId, sourceSessionId, quote: quote ?? '',
        mode: mode ?? 'recent', title, question: '',
      })
      persistDrafts()
      const sidebar = currentCtx.sidebarRight
      const address = draftAddress(sidechatId)
      if (typeof sidebar.openResourceIn === 'function') {
        sidebar.openResourceIn(sourceSessionId, address, { kind: 'sidechat' })
      } else {
        sidebar.openResource(address, { kind: 'sidechat' })
      }
      return sidechatId
    }

    function openChild(childId, parentSessionId, sidechatId) {
      const address = childAddress(childId, parentSessionId, sidechatId)
      const sidebar = currentCtx.sidebarRight
      if (typeof sidebar.openResourceIn === 'function') {
        sidebar.openResourceIn(parentSessionId, address, { kind: 'sidechat' })
      } else {
        sidebar.openResource(address, { kind: 'sidechat' })
      }
    }

    function mergePendingText(existing, text) {
      if (existing === undefined || existing === '') return text
      const parts = existing.split('\n\n')
      if (!parts.includes(text)) parts.push(text)
      return parts.join('\n\n')
    }

    function insertDraft(parentSessionId, text) {
      if (text === '') return false
      const next = mergePendingText(pendingDrafts.get(parentSessionId), text)
      pendingDrafts.set(parentSessionId, next)
      persistPending()
      let delivered = false
      for (const listener of [...draftListeners]) {
        try { if (listener(parentSessionId) === true) delivered = true } catch {}
      }
      return delivered
    }

    function menuButton(label, onClick) {
      return h('button', {
        type: 'button', role: 'menuitem', style: styles.menuButton,
        onPointerDown: event => event.preventDefault(),
        onClick,
      }, label)
    }

    function SelectionMenu(props) {
      const text = props.readText()
      if (text === null || text.trim() === '') return null
      const child = childParents.get(props.sessionId)
      const quote = () => {
        const pending = pendingDrafts.get(props.sessionId)
        const combined = mergePendingText(pending, text)
        let inserted = false
        try { inserted = props.inputActions.insertQuote(combined) !== false } catch { inserted = false }
        if (inserted) {
          if (pending !== undefined) {
            pendingDrafts.delete(props.sessionId)
            persistPending()
          }
          props.clearSelection(); props.dismiss()
        } else {
          pendingDrafts.set(props.sessionId, combined)
          persistPending()
          window.alert('已暂存到草稿队列；请再次点击「添加到对话」触发插入（不会自动插入）')
        }
      }
      if (child !== undefined) {
        return h('div', { style: styles.menu, role: 'menu', 'aria-label': '侧边聊天动作' },
          menuButton('添加到对话', quote),
          h('span', { style: styles.menuDivider, 'aria-hidden': 'true' }),
          menuButton('插入主会话草稿', () => {
            props.clearSelection(); props.dismiss()
            const inserted = insertDraft(child.parentSessionId, text)
            window.alert(inserted
              ? '已插入主会话草稿（未发送）'
              : '已暂存到主会话草稿队列；请切到主会话后再次执行「插入主会话草稿」触发插入（不会自动插入）')
          }),
          h('span', { style: styles.menuDivider, 'aria-hidden': 'true' }),
          menuButton('回传主会话', () => {
            props.clearSelection(); props.dismiss()
            void rpc('deliver', { sidechatId: child.sidechatId, text, messageId: deliveryId(child.sidechatId, text) })
              .then(result => {
                window.alert(result?.status === 'queued' || result?.status === 'accepted'
                  ? '已加入回传队列，状态待确认；主会话确认落盘前不会显示“已发送”'
                  : '回传状态未知，请检查主会话，避免重复发送')
              })
              .catch(error => { window.alert('回传状态未知，请检查主会话，避免重复发送；再次点击同一选区会复用同一操作 ID。' + (error?.message ?? error)) })
          }),
        )
      }
      return h('div', { style: styles.menu, role: 'menu', 'aria-label': '侧边聊天动作' },
        menuButton('添加到对话', quote),
        h('span', { style: styles.menuDivider, 'aria-hidden': 'true' }),
        menuButton('在侧边聊天中提问', () => {
          props.clearSelection(); props.dismiss()
          openDraft(props.sessionId, text, 'recent')
        }),
      )
    }

    function OpenButton(props) {
      React.useEffect(() => {
        const inputActions = props.inputActions
        if (inputActions === undefined || typeof inputActions?.insertQuote !== 'function') return undefined
        const apply = id => {
          if (id !== props.sessionId) return false
          const text = pendingDrafts.get(props.sessionId)
          if (text === undefined) return false
          let inserted = false
          try { inserted = inputActions.insertQuote(text) !== false } catch { inserted = false }
          if (inserted) {
            pendingDrafts.delete(props.sessionId)
            persistPending()
          }
          return inserted
        }
        draftListeners.add(apply)
        return () => { draftListeners.delete(apply) }
      }, [props.sessionId, props.inputActions])
      if (typeof props.sessionId !== 'string' || props.sessionId === '') return null
      const openFromCurrent = async () => {
        let sourceSessionId
        try {
          const value = await rpc('list')
          const chat = (value?.chats ?? []).find(item => item?.childId === props.sessionId)
          if (chat?.parentSessionId) {
            childParents.set(props.sessionId, {
              sidechatId: chat.sidechatId,
              parentSessionId: chat.parentSessionId,
            })
            sourceSessionId = chat.parentSessionId
          }
        } catch {
          window.alert('无法确认来源会话，请稍后重试')
          return
        }
        sourceSessionId = sourceSessionId ?? childParents.get(props.sessionId)?.parentSessionId ?? props.sessionId
        openDraft(sourceSessionId, '', 'recent')
      }
      return h('button', {
        type: 'button', title: '新建侧边聊天', 'aria-label': '新建侧边聊天',
        style: styles.composerEntry,
        onClick: () => void openFromCurrent(),
      }, '侧聊')
    }

    function DraftShell({ draft, onClose }) {
      const questionRef = React.useRef(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [hasText, setHasText] = useState(String(draft.question ?? '').trim() !== '')
      const [model, setModel] = useState(null)
      const [createdChild, setCreatedChild] = useState(draft.createdChild ?? null)
      React.useEffect(() => {
        let live = true
        rpc('model').then(value => { if (live) setModel(value) }).catch(() => {})
        return () => { live = false }
      }, [])
      const modelLabel = model === null
        ? ''
        : [model.model, model.reasoningEffort].filter(value => typeof value === 'string' && value !== '').join(' · ')
      const submit = async () => {
        const question = String(questionRef.current?.value ?? '').trim()
        if (busy || question === '') return
        setBusy(true); setError('')
        try {
          const result = await rpc('create', {
            sidechatId: draft.sidechatId,
            sourceSessionId: draft.sourceSessionId,
            quote: draft.quote,
            question,
            title: draft.title ?? '侧边聊天',
            mode: 'recent',
          })
          childParents.set(result.childId, {
            sidechatId: result.sidechatId,
            parentSessionId: result.parentSessionId,
          })
          childTitles.set(result.childId, draft.title ?? question.slice(0, 40))
          persistChildTitles()
          const created = {
            childId: result.childId,
            parentSessionId: result.parentSessionId,
            sidechatId: result.sidechatId,
          }
          draft.createdChild = created
          persistDrafts()
          setCreatedChild(created)
          setError('')
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setBusy(false)
        }
      }
      const retryDraft = async () => {
        setBusy(true); setError('')
        try {
          const result = await rpc('retry', { sidechatId: draft.sidechatId })
          const chat = result?.chat
          if (chat !== undefined && typeof chat.childId === 'string' && typeof chat.parentSessionId === 'string' && chat.status === 'child') {
            const currentQuestion = String(questionRef.current?.value ?? '').trim()
            if (typeof chat.question !== 'string' || chat.question !== currentQuestion) {
              const created = {
                childId: chat.childId,
                parentSessionId: chat.parentSessionId,
                sidechatId: chat.sidechatId,
              }
              draft.createdChild = created
              persistDrafts()
              setCreatedChild(created)
              setError('该草稿已按旧问题创建；可打开旧侧聊，或关闭草稿后新建。当前问题未发送。')
              return
            }
            childParents.set(chat.childId, { sidechatId: chat.sidechatId, parentSessionId: chat.parentSessionId })
            childTitles.set(chat.childId, chat.title ?? draft.title ?? '侧边聊天')
            persistChildTitles()
            const created = {
              childId: chat.childId,
              parentSessionId: chat.parentSessionId,
              sidechatId: chat.sidechatId,
            }
            draft.createdChild = created
            persistDrafts()
            setCreatedChild(created)
            setError('')
            return
          }
          if (chat?.status === 'promoted' || typeof result?.promotedSessionId === 'string') {
            setError('已保存为独立会话：' + (chat?.promotedSessionId ?? result.promotedSessionId))
            return
          }
          if (chat?.status === 'create-failed') {
            setError(chat.error ?? '创建未完成；请重新发送或新建侧聊')
            return
          }
          setError(chat?.error ?? '仍未恢复，稍后再试')
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setBusy(false)
        }
      }
      const abandonDraft = async () => {
        const currentQuestion = String(questionRef.current?.value ?? draft.question ?? '')
        setBusy(true); setError('')
        try {
          await rpc('abandon', { sidechatId: draft.sidechatId })
          const sourceSessionId = draft.sourceSessionId
          const quote = draft.quote
          const nextId = openDraft(sourceSessionId, quote, 'recent')
          const next = drafts.get(nextId)
          if (next !== undefined) {
            next.question = currentQuestion
            persistDrafts()
          }
          drafts.delete(draft.sidechatId)
          persistDrafts()
          skipCloseConfirm.add(draft.sidechatId)
          try { onClose?.() } catch {}
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setBusy(false)
        }
      }
      const closeCreated = () => {
        try { onClose?.() } catch {}
      }
      const openCreated = () => {
        try {
          openChild(createdChild.childId, createdChild.parentSessionId, createdChild.sidechatId)
          setError('已请求打开侧聊；若没出现，请切回来源主会话后再点“打开侧聊”。')
        } catch (openError) {
          setError('无法打开右侧栏；草稿已保留。' + (openError?.message ?? openError))
        }
      }
      if (createdChild !== null) {
        return h('div', { style: styles.draftChat },
          h('div', { style: styles.draftBody },
            h('div', { style: styles.draftEmpty }, '侧聊已创建'),
            h('div', { style: styles.quote }, 'child ' + createdChild.childId.slice(0, 8)),
            error === '' ? null : h('div', { style: styles.error }, error),
          ),
          h('div', { style: styles.draftFooter },
            h('button', { type: 'button', style: styles.send, onClick: openCreated }, '打开侧聊'),
            h('button', { type: 'button', style: styles.toolbarButton, onClick: closeCreated }, '关闭草稿'),
          ),
        )
      }
      return h('div', { style: styles.draftChat },
        h('div', { style: styles.draftBody },
          h('div', { style: styles.draftEmpty },
            draft.quote === '' ? '基于当前会话的新侧边聊天' : '已引用选区，输入问题后发送'),
          draft.quote === '' ? null : h('div', { style: styles.quote }, draft.quote),
          error === '' ? null : h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: styles.error }, error),
            h('button', { type: 'button', style: styles.toolbarButton, disabled: busy, onClick: () => void retryDraft() }, '重试恢复'),
            h('button', { type: 'button', style: styles.toolbarButton, disabled: busy, onClick: () => void abandonDraft() }, '放弃并新建'),
          ),
        ),
        h('div', { style: styles.draftComposer },
          h('textarea', {
            ref: questionRef,
            style: styles.draftInput,
            defaultValue: draft.question ?? '',
            disabled: busy,
            autoFocus: true,
            placeholder: '基于左侧主会话提问',
            onInput: event => {
              draft.question = event.target.value
              setHasText(event.target.value.trim() !== '')
              persistDrafts()
            },
            onKeyDown: event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit() }
            },
          }),
          h('div', { style: styles.draftFooter },
            h('button', {
              type: 'button', title: '新建侧边聊天', 'aria-label': '新建侧边聊天',
              style: styles.plusButton,
              onPointerDown: event => { event.preventDefault(); event.stopPropagation() },
              onClick: event => { event.preventDefault(); event.stopPropagation(); openDraft(draft.sourceSessionId, '', 'recent') },
            }, '+'),
            h('span', { style: { flex: 1 } }),
            modelLabel === '' ? null : h('span', { style: styles.modelBadge, title: '模型在创建时固定' }, modelLabel),
            h('button', {
              type: 'button', 'aria-label': '发送', title: '发送',
              style: busy || !hasText ? styles.sendIconDisabled : styles.sendIcon,
              disabled: busy || !hasText, onClick: () => void submit(),
            }, busy ? h('span', { style: { fontSize: 12 } }, '…') : h('svg', {
              width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
              stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
            }, h('path', { d: 'M12 19V5M6 11l6-6 6 6' }))),
          ),
        ),
      )
    }

    function collapseRightSidebar() {
      const buttons = [...document.querySelectorAll('button')]
      const target = buttons.find(button => {
        const label = (button.getAttribute('aria-label') ?? '').toLowerCase()
        const text = (button.textContent ?? '').trim().toLowerCase()
        return label.includes('收起右侧边栏') || label.includes('collapse right sidebar')
          || text === '收起侧边栏' || text === 'collapse sidebar'
      })
      target?.click()
    }

    function SidechatTabTitle({ useTabInfo, useSessions }) {
      const info = useTabInfo()
      const parsed = parseAddress(info.tab.contentId)
      const sessionTitle = useSessions(state => parsed?.kind === 'child' ? state.byId[parsed.childId]?.title : undefined)
      const title = typeof sessionTitle === 'string' && sessionTitle.trim() !== '' ? sessionTitle : info.tab.title
      return h(React.Fragment, null,
        h('span', { style: { display: 'inline-flex', alignItems: 'center', marginRight: 6, flex: 'none', verticalAlign: 'middle' }, 'aria-hidden': 'true' },
          h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: 'M4 5.5h16v10.5H9l-5 4V5.5z' }),
            h('circle', { cx: 9, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 12, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 15, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
          ),
        ),
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle' } }, title),
      )
    }

    function SidechatGuideEntry(props) {
      const info = props.useTabInfo()
      const session = props.useSession(value => value)
      const [hover, setHover] = useState(false)
      if (session === undefined || session.blank === true
        || (session.awaitingFirstTurn === true && session.running !== true)) return null
      const open = () => {
        if (typeof props.sessionId !== 'string') return
        openDraft(props.sessionId, '', 'recent')
        try { info.tab.actions?.close?.() } catch {}
      }
      return h('button', {
        type: 'button',
        style: hover
          ? { ...styles.guideCard, background: 'var(--dsw-alias-interactive-bg-hover)' }
          : styles.guideCard,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onClick: open,
      },
        h('span', { style: styles.guideIcon, 'aria-hidden': 'true' },
          h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: 'M4 5.5h16v10.5H9l-5 4V5.5z' }),
            h('circle', { cx: 9, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 12, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 15, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
          ),
        ),
        h('span', { style: { overflow: 'hidden', fontSize: 14, lineHeight: 1.4, whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, '侧边聊天'),
      )
    }

    function ChildToolbar({ value }) {
      const [busy, setBusy] = useState(false)
      const [status, setStatus] = useState('')
      const [workspaceId, setWorkspaceId] = useState('')
      const [workspaces, setWorkspaces] = useState([])
      const [workspaceInvalid, setWorkspaceInvalid] = useState(false)
      const [saved, setSaved] = useState(false)
      const loadSeq = React.useRef(0)
      const applyWorkspaceList = (list, seq) => {
        if (seq !== undefined && seq !== loadSeq.current) return
        setWorkspaces(list)
      }
      const loadWorkspaces = async () => {
        const seq = ++loadSeq.current
        try {
          const result = await rpc('workspaces')
          applyWorkspaceList(Array.isArray(result?.workspaces) ? result.workspaces : [], seq)
        } catch {}
      }
      React.useEffect(() => {
        let live = true
        const seq = ++loadSeq.current
        rpc('workspaces').then(result => {
          if (live) applyWorkspaceList(Array.isArray(result?.workspaces) ? result.workspaces : [], seq)
        }).catch(() => {})
        return () => { live = false }
      }, [])
      React.useEffect(() => {
        if (workspaceId === '') { setWorkspaceInvalid(false); return }
        const valid = workspaces.some(workspace => workspace.id === workspaceId && workspace.available !== false)
        setWorkspaceInvalid(!valid)
        if (!valid) setStatus('所选 Workspace 已不可用，请重新选择')
      }, [workspaces, workspaceId])
      const promote = async () => {
        if (saved) { setStatus('该侧聊已保存为独立会话，不能再次保存到其他 Workspace'); return }
        if (busy) return
        if (workspaceInvalid) { setStatus('所选 Workspace 已不可用，请重新选择'); return }
        const targetWorkspaceId = workspaceId
        setBusy(true); setStatus('保存中…')
        try {
          if (targetWorkspaceId !== '') {
            const seq = ++loadSeq.current
            const latest = await rpc('workspaces')
            const list = Array.isArray(latest?.workspaces) ? latest.workspaces : []
            applyWorkspaceList(list, seq)
            if (!list.some(workspace => workspace.id === targetWorkspaceId && workspace.available !== false)) {
              setWorkspaceInvalid(true)
              setStatus('所选 Workspace 已不可用，请重新选择')
              return
            }
          }
          const result = await rpc('promote', {
            sidechatId: value.sidechatId,
            ...(targetWorkspaceId === '' ? {} : { workspaceId: targetWorkspaceId }),
          })
          setSaved(true)
          if (typeof result.workspaceId === 'string') setWorkspaceId(result.workspaceId)
          else setWorkspaceId('')
          setStatus('已保存为独立会话：' + result.promotedSessionId)
        } catch (error) {
          setStatus('保存失败：' + (error?.message ?? error))
        } finally { setBusy(false) }
      }
      const availableWorkspaces = workspaces.filter(workspace => workspace.available !== false)
      return h(React.Fragment, null,
        h('div', { style: styles.toolbar },
          h('button', { type: 'button', style: styles.toolbarButton, title: '新建侧边聊天', 'aria-label': '新建侧边聊天', onPointerDown: event => event.stopPropagation(), onClick: event => { event.stopPropagation(); openDraft(value.parentId, '', 'recent') } }, '+'),
          h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '侧聊'),
          availableWorkspaces.length === 0 && !workspaceInvalid ? null : h('select', {
            style: styles.workspaceSelect,
            value: workspaceId,
            title: '保存目标 Workspace',
            disabled: saved || busy,
            onFocus: () => void loadWorkspaces(),
            onChange: event => { setWorkspaceId(event.target.value); setWorkspaceInvalid(false); setStatus('') },
          },
            h('option', { value: '' }, '来源 Workspace'),
            workspaceInvalid && workspaceId !== '' ? h('option', { value: workspaceId, disabled: true }, '已失效的 Workspace（请重新选择）') : null,
            ...availableWorkspaces.map(workspace => h('option', {
              key: workspace.id,
              value: workspace.id,
            }, `${workspace.name ?? workspace.id} — ${workspace.path ?? '无目录'}`)),
          ),
          h('button', { type: 'button', style: styles.toolbarButton, title: '刷新 Workspace', disabled: busy || saved, onClick: () => void loadWorkspaces() }, '↻'),
          h('button', { type: 'button', style: styles.toolbarButton, onClick: collapseRightSidebar }, '收起'),
          h('button', { type: 'button', style: styles.toolbarButton, disabled: busy || saved || workspaceInvalid, onClick: () => void promote() }, '保存到来源'),
        ),
        status === '' ? null : h('div', { style: styles.statusLine, role: 'status' }, status),
      )
    }

    function FixedChatConversationView(props) {
      return props.renderSlot('conversation.session', { view: 'chat' })
    }

    function ConversationSlotPanel({ sessionId, useSession, useConversation, useSessions, renderFactorySlot }) {
      const session = useSession(value => value)
      const conversation = useConversation(value => value)
      const active = conversation.activeTargets.size > 0
        || (!session.blank && !session.awaitingFirstTurn)
        || session.running
      const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
      const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
      const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
      const phase = settling ? 'settling' : hero ? 'hero' : 'active'
      return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
        slots: { views: FixedChatConversationView },
      })
    }

    function SidechatTab({ useResource, useTabInfo, SessionProvider, renderSlot }) {
      const info = useTabInfo()
      const resource = useResource(info.tab.contentId)
      const value = resource?.value
      const closeTab = () => { try { info.tab.actions?.close?.() } catch {} }
      if (value === undefined) {
        return h('div', { style: { padding: 16, color: 'var(--dsw-alias-label-secondary, #6b6b66)', fontSize: 13 } }, '侧聊加载中…')
      }
      if (value.kind === 'missing') {
        return h('div', { style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
          h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b6b66)' } }, '这个侧聊草稿已失效（页面已刷新）。请关闭后重新打开侧聊。'),
          h('button', { type: 'button', style: styles.toolbarButton, onClick: closeTab }, '关闭标签页'),
        )
      }
      if (value.kind === 'draft') {
        return h(DraftShell, { draft: value, onClose: closeTab })
      }
      return h('div', { style: styles.tab },
        h(ChildToolbar, { value }),
        h('div', { style: styles.conversation },
          h('div', { style: { position: 'absolute', inset: 0, display: 'flex', minWidth: 0, minHeight: 0 } },
            h(SessionProvider, { session: value.reference }, renderSlot('sidechat.chat.conversation', {})),
          ),
        ),
      )
    }

    function apply(ctx) {
      currentCtx = ctx
      ctx.effect(() => ctx.resources.register({
        protocol: 'sidechat',
        async *open(address, { signal }) {
          const parsed = parseAddress(address)
          if (parsed === undefined) throw new Error(`sidechat: invalid resource address ${address}`)
          if (parsed.kind === 'draft') {
            const draft = drafts.get(parsed.sidechatId)
            if (draft === undefined) {
              yield { ok: true, value: { kind: 'missing', sidechatId: parsed.sidechatId } }
              await waitForAbort(signal)
              return
            }
            yield { ok: true, value: draft }
            await waitForAbort(signal)
            return
          }
          const reference = ctx.sessions.retain({
            parentSessionId: parsed.parent,
            childSessionId: parsed.childId,
            mode: 'continuable',
          }, { source: 'sidechat', signal })
          childParents.set(parsed.childId, { sidechatId: parsed.sidechatId, parentSessionId: parsed.parent })
          try {
            yield {
              ok: true,
              value: {
                kind: 'child',
                childId: parsed.childId,
                parentId: parsed.parent,
                sidechatId: parsed.sidechatId,
                reference,
              },
            }
            await waitForAbort(signal)
          } finally {
            reference.release()
          }
        },
      }), 'sidechat: resources')

      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: 'dsh-sidechat',
        kind: 'sidechat',
        patterns: ['dsh-resource://sidechat/**'],
        priority: 'extension',
        keepMounted: true,
        canOpen: address => parseAddress(address) !== undefined,
        guide: [{ id: 'new', order: 10, title: () => '侧边聊天' }],
        title: address => {
          const parsed = parseAddress(address)
          if (parsed === undefined) return '侧边聊天'
          if (parsed.kind === 'draft') return drafts.get(parsed.sidechatId)?.title ?? '侧边聊天'
          const child = ctx.sessions.list.getSnapshot().byId[parsed.childId]
          const sessionTitle = typeof child?.title === 'string' ? child.title.trim() : ''
          if (sessionTitle !== '') return sessionTitle
          return childTitles.get(parsed.childId) ?? '侧边聊天'
        },
      }), 'sidechat: tab type')

      ctx.effect(() => ctx.sidebarRight.registerCloseHandler('sidechat', (_sessionId, tab) => {
        const parsed = parseAddress(tab.contentId)
        if (parsed === undefined) return
        if (skipCloseConfirm.delete(parsed.sidechatId)) return
        if (typeof window === 'undefined' || typeof window.confirm !== 'function') return
        const draft = parsed.kind === 'draft' ? drafts.get(parsed.sidechatId) : undefined
        const message = parsed.kind === 'child'
          ? '关闭侧聊标签页？\n\nchild 会话会保留，不会被删除。'
          : (draft?.createdChild !== undefined
            ? '关闭侧聊标签页？\n\nchild 会话和本地草稿会保留，不会被删除。'
            : '关闭草稿标签页？\n\n草稿只会关闭界面，不会被发送或删除。')
        if (!window.confirm(message)) throw new Error('用户取消关闭侧聊标签页')
      }), 'sidechat: close confirmation')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: 'dsh-sidechat',
        children: { 'sidechat.chat.conversation': { kind: 'single', scope: 'session' } },
      }, SidechatTab)), 'sidechat: tab body')

      ctx.effect(() => ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({
        name: 'sidebar.right.tab.guide.entry',
        key: 'dsh-sidechat',
      }, SidechatGuideEntry)), 'sidechat: guide entry')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: 'dsh-sidechat',
      }, SidechatTabTitle)), 'sidechat: tab title')

      ctx.effect(() => ctx.slots.inject('sidechat.chat.conversation', () => ctx.slots.register({
        name: 'sidechat.chat.conversation',
      }, ConversationSlotPanel)), 'sidechat: conversation')

      ctx.effect(() => ctx.uiConversation.interactions.register({
        id: 'dsh-sidechat-selection',
        onInteraction(request) {
          if (request.trigger !== 'selection') return
          const text = request.readText()
          if (text === null || text.trim() === '') return
          request.open()
        },
      }), 'sidechat: selection interaction')

      ctx.effect(() => ctx.slots.inject('conversation.chat.text-interaction', () => ctx.slots.register({
        name: 'conversation.chat.text-interaction',
        key: 'dsh-sidechat-selection',
      }, SelectionMenu)), 'sidechat: selection menu')

      ctx.effect(() => ctx.slots.inject('conversation.chat.text-interaction', () => ctx.slots.register({
        name: 'conversation.chat.text-interaction',
        key: 'quote',
        priority: -100,
      }, SelectionMenu)), 'sidechat: quote menu override')

      ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'sidechat-open',
        order: 100,
      }, OpenButton)), 'sidechat: composer bridge')

      void rpc('list').then(value => {
        for (const chat of value?.chats ?? []) {
          if (chat?.childId && typeof chat.title === 'string') childTitles.set(chat.childId, chat.title)
          if (chat?.childId && chat?.parentSessionId) {
            childParents.set(chat.childId, { sidechatId: chat.sidechatId, parentSessionId: chat.parentSessionId })
          }
        }
        persistChildTitles()
      }).catch(() => {})
    }

    return { name: 'dsh-sidechat', inject: ['connection', 'slots', 'sessions', 'uiConversation', 'sidebarRight', 'sidebarRightTabs', 'resources'], apply }
  },
})
