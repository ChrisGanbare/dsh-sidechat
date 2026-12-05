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
    const followupInputs = new Map()
    const pendingDrafts = new Map()
    const pendingListeners = new Set()
    const deliveryAttempts = new Map()
    const latestDeliveries = new Map()
    const deliveryListeners = new Set()
    const sendingDeliveries = new Set()
    const lifecycles = new Map()
    const lifecycleListeners = new Set()
    const anchorRequests = new WeakMap()
    const closeNoticeListeners = new Set()
    let closeNoticeSource = null
    const DRAFTS_KEY = 'dsh-sidechat:drafts:' + window.location.origin
    const PENDING_KEY = 'dsh-sidechat:pending:' + window.location.origin
    const TITLES_KEY = 'dsh-sidechat:titles:' + window.location.origin
    const DELIVERY_KEY = 'dsh-sidechat:deliveries:' + window.location.origin
    const titleSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    function displayTitle(value, fallback) {
      const text = value.trim().replace(/\s+/g, ' ').replace(/[\uD800-\uDFFF]/gu, '')
      if (text.length <= 60) return text || fallback
      let end = 0
      for (const { index, segment } of titleSegmenter.segment(text)) {
        if (index + segment.length > 60) break
        end = index + segment.length
      }
      return text.slice(0, end) || fallback
    }
    try {
      const storedTitles = JSON.parse(window.localStorage.getItem(TITLES_KEY) ?? '[]')
      if (Array.isArray(storedTitles)) {
        for (const item of storedTitles) {
          if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') {
            childTitles.set(item[0], displayTitle(item[1], '侧聊'))
          }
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
          if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
          const blocks = typeof entry[1] === 'string' ? [entry[1]] : entry[1]
          if (Array.isArray(blocks)) {
            const quotes = [...new Set(blocks.filter(block => typeof block === 'string' && block.trim() !== ''))]
            if (quotes.length !== 0) pendingDrafts.set(entry[0], quotes)
          }
        }
      }
    } catch {}
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(DELIVERY_KEY) ?? '[]')
      if (Array.isArray(stored)) {
        for (const attempt of stored) {
          if (typeof attempt?.sidechatId === 'string' && typeof attempt?.messageId === 'string'
            && typeof attempt?.childId === 'string' && typeof attempt?.targetSessionId === 'string'
            && ['not-sent', 'queued', 'received', 'unknown'].includes(attempt.status)) {
            rememberDelivery(attempt)
          }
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
      for (const listener of pendingListeners) listener()
    }
    let currentCtx = null
    let deliveryDialog

    const uuid = () => crypto.randomUUID()
    const newSidechatLabel = '新建侧聊'
    const historyLabel = '侧聊记录'
    const deliveryLabels = {
      'not-sent': '未发出', 'queued': '已入队',
      'received': '主会话已收到', 'unknown': '结果未知',
    }
    const deliveryRetryNotes = new Map([
      ['来源主会话离线，尚未发出。重新打开来源后可以重试。', '来源主会话离线。内容已保留，请打开来源主会话后重试。'],
      ['侧聊正在关闭，尚未发出。重新打开侧聊后可以重试。', '侧聊正在关闭。内容已保留，请重新打开侧聊后重试。'],
      ['来源会话已归档，尚未发出。恢复来源后可以重试。', '来源会话已归档。内容已保留，请恢复来源会话后重试。'],
    ])
    const followupRetryNotes = new Map([
      ['追问尚未提交。问题已保留，请先打开来源会话。', '追问尚未提交。问题已保留，请先打开来源会话。'],
      ['侧聊正在关闭，追问尚未提交。请重新打开侧聊。', '侧聊正在关闭。问题已保留，请重新打开侧聊后重试。'],
      ['来源会话已归档。侧聊记录会保留，请先恢复来源会话。', '来源会话已归档。问题已保留，请恢复来源会话后重试。'],
      ['侧聊正在停止、结束或已归档。记录会保留，请在恢复后再操作。', '侧聊暂时不能接收追问。问题已保留，请在侧聊恢复后重试。'],
      ['侧聊仍在旧的运行状态中。请等当前处理结束后再操作。', '追问尚未提交。问题已保留，请等当前回答结束后再提交。'],
    ])
    const lifecycleLabels = {
      stopping: '停止本轮待确认', ending: '结束归档待确认', archived: '已归档 · 只读',
      restoring: '恢复待确认',
    }
    const lifecycleNextSteps = {
      stopping: '排队追问会保留，请核对本轮状态。',
      ending: '侧聊记录会保留。请核对状态，或继续结束并归档。',
      restoring: '归档记录会保留，请核对恢复状态。',
    }
    const lifecycleOutcomes = new Map([
      ['已停止本轮，排队追问可继续', '已停止本轮，排队追问可继续'],
      ['已停止本轮，已排队追问按宿主规则保留', '已停止本轮，排队追问可继续'],
      ['本轮已结束', '本轮已结束'],
      ['宿主已确认该轮结束', '本轮已结束'],
      ['已恢复原侧聊会话', '已恢复原侧聊会话'],
    ])
    const lifecycleFailures = {
      lifecycleState: '暂时无法核对侧聊状态。记录会保留，请稍后核对状态。',
      stopTurn: '暂时无法确认本轮是否停止。排队追问会保留，请核对状态。',
      endSidechat: '暂时无法确认归档结果。侧聊记录会保留，请核对状态。',
      restoreSidechat: '暂时无法确认恢复结果。记录会保留，请核对状态。',
    }
    const createUnknown = '创建未确认。草稿已保留，请核对创建状态。'

    const styles = {
      menu: {
        display: 'flex', alignItems: 'center', gap: 4, padding: 4, borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)', border: '1px solid var(--dsw-alias-border-l3, #888)',
        boxShadow: '0 8px 24px rgba(0,0,0,.28)',
        maxWidth: 'min(360px, calc(100vw - 24px))', flexWrap: 'wrap',
      },
      menuButton: {
        border: '1px solid transparent', borderRadius: 7, padding: '6px 10px', cursor: 'pointer',
        background: 'transparent', color: 'var(--dsw-alias-label-primary, CanvasText)',
        fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap',
      },
      tab: {
        display: 'flex', flexDirection: 'column', width: '100%', height: '100%',
        minWidth: 0, minHeight: 0, overflow: 'hidden', position: 'relative',
      },
      toolbar: {
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, padding: '6px 10px',
        flex: 'none',
        borderBottom: '1px solid var(--dsw-alias-border-l2, #d8d4ca)',
        color: 'var(--dsw-alias-label-secondary, #6b6b66)', fontSize: 12,
      },
      toolbarAction: {
        display: 'inline-flex', alignItems: 'center', flex: 'none', boxSizing: 'border-box',
        fontFamily: 'inherit', lineHeight: 'inherit',
      },
      toolbarButton: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: '7px',
        padding: '4px 8px', cursor: 'pointer', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1d1d1b)', fontSize: '12px', whiteSpace: 'nowrap',
      },
      dialog: {
        width: 'min(500px, calc(100vw - 32px))', boxSizing: 'border-box', padding: '20px',
        border: '1px solid var(--dsw-alias-border-l3, #888)', borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)', color: 'var(--dsw-alias-label-primary, CanvasText)',
      },
      dialogTitle: { fontSize: '16px', margin: '0 0 12px' },
      dialogActions: {
        display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
        flexWrap: 'wrap', gap: '8px', marginTop: '12px',
      },
      conversation: {
        position: 'relative', flex: 1, width: '100%', minWidth: 0, minHeight: 0,
        overflow: 'hidden',
      },
      draft: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10, height: '100%', boxSizing: 'border-box' },
      quote: {
        display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'start',
        gap: '4px 8px', minWidth: 0, padding: '6px 8px', fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2, GrayText)', borderRadius: 8,
        color: 'var(--dsw-alias-label-primary, CanvasText)',
        background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas))',
      },
      quoteBody: {
        gridColumn: '1 / -1', minWidth: 0, maxHeight: 68, overflow: 'auto',
        whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      },
      textarea: {
        width: '100%', minHeight: 120, resize: 'vertical', boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 8,
        padding: 10, font: 'inherit', color: 'var(--dsw-alias-label-primary, #1d1d1b)',
        background: 'var(--dsw-alias-bg-elevated, #fff)',
      },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      closeNotice: {
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '6px 10px',
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        color: 'var(--dsw-alias-label-primary, CanvasText)', fontSize: 13,
      },
      select: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 7,
        padding: '5px 8px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #1d1d1b)',
      },
      send: {
        border: '1px solid transparent', borderRadius: '7px', padding: '4px 8px', cursor: 'pointer',
        background: '#3b6ef6', color: '#fff', fontSize: '12px', fontWeight: '600', whiteSpace: 'nowrap',
      },
      composerEntry: {
        flex: 'none', border: 0, borderRadius: 6, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: '24px',
        padding: '0 6px', cursor: 'pointer',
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
        display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0,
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
        borderRadius: 12, border: '1px solid var(--dsw-alias-border-l3, #888)',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
      },
      draftInput: {
        width: '100%', minHeight: 64, border: 0, resize: 'vertical',
        background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 14,
        boxSizing: 'border-box',
      },
      draftFooter: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
      },
      followupInput: {
        boxSizing: 'border-box', width: '100%', minWidth: 0,
        display: 'block', fieldSizing: 'content', minBlockSize: '2.5em', maxBlockSize: 'min(10em, 30dvh)',
        margin: 0, padding: '3px', border: 0, resize: 'none', overflowY: 'auto',
        background: 'transparent', color: 'var(--dsw-alias-label-primary, CanvasText)',
        font: 'inherit', fontSize: 14, lineHeight: 1.5,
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
        if (parts[0] === 'history' && parts[1]) return { kind: 'history', parentId: decodeURIComponent(parts[1]) }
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
    function historyAddress(parentId) { return `dsh-resource://sidechat/history/${encodeURIComponent(parentId)}` }
    function childAddress(childId, parent, sidechatId) {
      const query = new URLSearchParams({ parent, sidechat: sidechatId })
      return `dsh-resource://sidechat/session/${encodeURIComponent(childId)}?${query}`
    }

    class SidechatNotice extends Error {}

    function notice(error, fallback) {
      return error instanceof SidechatNotice ? error.message : fallback
    }

    async function rpc(method, payload = {}) {
      try {
        const connection = currentCtx?.get('connection')
        if (typeof connection?.rpc?.call !== 'function') throw new Error('Sidechat connection is unavailable')
        const result = await connection.rpc.call('/sidechat', method, payload)
        if (result?.ok === true) return result.value
        const { code, message } = result?.error ?? {}
        if (code === 'sidechat/request-failed' && typeof message === 'string' && message !== '') {
          throw new SidechatNotice(message)
        }
        throw new Error(message ?? 'Sidechat request failed')
      } catch (error) {
        if (!(error instanceof SidechatNotice)) console.warn('[sidechat] Request failed', method, error)
        throw error
      }
    }

    function subscribeToLifecycle(listener) {
      lifecycleListeners.add(listener)
      return () => lifecycleListeners.delete(listener)
    }

    function setLifecycle(sidechatId, state) {
      lifecycles.set(sidechatId, state)
      for (const listener of lifecycleListeners) listener()
    }

    function useLifecycle(sidechatId) {
      return React.useSyncExternalStore(subscribeToLifecycle, () => lifecycles.get(sidechatId))
    }

    function changingLifecycle(state) {
      return state?.pending !== undefined && state.pending !== 'lifecycleState'
    }

    function lifecycleWritable(state) {
      return state?.record?.lifecycle === 'active' && state.record.sourceState === 'active' && !changingLifecycle(state)
    }

    function sidechatWritable(sidechatId) {
      return lifecycleWritable(lifecycles.get(sidechatId))
    }

    async function requestLifecycle(value, method = 'lifecycleState', details = {}) {
      const { sidechatId, childId, parentId } = value
      const previous = lifecycles.get(sidechatId)
      if (changingLifecycle(previous) || (previous?.pending && method === 'lifecycleState')) return
      const request = { record: previous?.record, pending: method }
      setLifecycle(sidechatId, request)
      try {
        const record = await rpc(method, {
          sidechatId, childId, sourceSessionId: parentId, ...details,
        })
        if (typeof record?.lifecycle !== 'string') throw new Error('宿主未返回侧聊状态。')
        if (lifecycles.get(sidechatId) === request) setLifecycle(sidechatId, { record })
      } catch (error) {
        if (lifecycles.get(sidechatId) === request) {
          setLifecycle(sidechatId, { error: notice(error, lifecycleFailures[method]) })
        }
      }
    }

    function captureContext(draft) {
      if (Object.hasOwn(draft, 'throughSeq')) return Promise.resolve(draft.throughSeq)
      if (anchorRequests.has(draft)) return anchorRequests.get(draft)
      const request = rpc('contextAnchor', { sourceSessionId: draft.sourceSessionId }).then(({ throughSeq }) => {
        if (throughSeq !== null && !Number.isSafeInteger(throughSeq)) throw new Error('来源上下文不可用')
        draft.throughSeq = throughSeq
        persistDrafts()
        return throughSeq
      }).finally(() => anchorRequests.delete(draft))
      anchorRequests.set(draft, request)
      return request
    }

    function hasSource(sessionId, session) {
      return typeof sessionId === 'string' && sessionId !== '' && session !== undefined
        && !session.blank && (!session.awaitingFirstTurn || session.running)
    }

    async function resolveSource(sessionId) {
      const known = childParents.get(sessionId)
      if (known !== undefined) return known.parentSessionId
      const result = await rpc('resolveSource', { sessionId })
      if (typeof result?.sourceSessionId !== 'string' || result.sourceSessionId === '') throw new Error('来源会话不可用')
      if (typeof result.sidechatId === 'string') {
        childParents.set(sessionId, { sidechatId: result.sidechatId, parentSessionId: result.sourceSessionId })
      }
      return result.sourceSessionId
    }

    function tabIsOpen(parentId, address) {
      return currentCtx.sidebarRight.openTabs.getSnapshot()
        .some(tab => tab.sessionId === parentId && tab.contentId === address)
    }

    function subscribeToCloseNotice(listener) {
      closeNoticeListeners.add(listener)
      return () => closeNoticeListeners.delete(listener)
    }

    function setCloseNotice(sourceSessionId) {
      if (closeNoticeSource === sourceSessionId) return
      closeNoticeSource = sourceSessionId
      for (const listener of closeNoticeListeners) listener()
    }

    function openSourceResource(parentId, address, options) {
      currentCtx.sidebarRight.openResourceIn(parentId, address, { kind: 'sidechat', ...options })
      const open = tabIsOpen(parentId, address)
      if (open && closeNoticeSource === parentId) setCloseNotice(null)
      return open
    }

    function openDraft(sourceSessionId, quote, options) {
      const sidechatId = uuid()
      const seqKey = 'dsh-sidechat:seq:' + window.location.origin + ':' + sourceSessionId
      let seq = 1
      try {
        seq = Number(window.localStorage.getItem(seqKey) ?? '0') + 1
        window.localStorage.setItem(seqKey, String(seq))
      } catch {}
      const title = '侧聊 ' + seq
      const draft = {
        kind: 'draft', sidechatId, sourceSessionId, quote: quote ?? '',
        title, question: '',
      }
      drafts.set(sidechatId, draft)
      persistDrafts()
      void captureContext(draft).catch(() => {})
      openSourceResource(sourceSessionId, draftAddress(sidechatId), options)
      return sidechatId
    }

    function rememberChild({ childId, parentSessionId, sidechatId, title }) {
      childParents.set(childId, { sidechatId, parentSessionId })
      if (typeof title === 'string' && title.trim() !== '') {
        childTitles.set(childId, displayTitle(title, '侧聊'))
        persistChildTitles()
      }
    }

    function getDraftInput(sessionId) {
      const scope = currentCtx.sessions.scope(sessionId)
      return scope?.get('conversation')?.input?.for(scope)
    }

    function queueDraftQuote(sessionId, selection) {
      const text = selection.replace(/\r\n?/g, '\n')
      if (text.trim() === '') return
      const pending = pendingDrafts.get(sessionId) ?? []
      if (pending.includes(text)) return
      pendingDrafts.set(sessionId, [...pending, text])
      persistPending()
    }

    function insertPendingDraftQuotes(sessionId) {
      const pending = pendingDrafts.get(sessionId)
      if (pending === undefined) return
      let count = 0
      let input
      try {
        input = getDraftInput(sessionId)
        if (input === undefined) return
        for (const text of pending) {
          const normalized = text.replace(/\r\n?/g, '\n')
          const hasQuote = input.draftSnapshot?.quotes?.some(quote => quote.text === normalized)
          if (!hasQuote && input.insertQuote(text) !== true) break
          count += 1
        }
      } catch {}
      if (count === 0) return
      if (count === pending.length) pendingDrafts.delete(sessionId)
      else pendingDrafts.set(sessionId, pending.slice(count))
      persistPending()
      try { input.notify('info', '已加入主会话草稿（未发送）') } catch {}
    }

    function insertDraft(sessionId, text) {
      queueDraftQuote(sessionId, text)
      insertPendingDraftQuotes(sessionId)
    }

    function subscribeToPending(listener) {
      pendingListeners.add(listener)
      return () => pendingListeners.delete(listener)
    }

    function subscribeToDeliveries(listener) {
      deliveryListeners.add(listener)
      return () => deliveryListeners.delete(listener)
    }

    function notifyDeliveryListeners() {
      for (const listener of deliveryListeners) listener()
    }

    function deliveryKey(sidechatId, messageId) {
      return JSON.stringify([sidechatId, messageId])
    }

    function rememberDelivery(attempt, previousMessageId = attempt.messageId) {
      const { sidechatId, messageId } = attempt
      const latest = latestDeliveries.get(sidechatId)
      if (latest?.status === 'received') deliveryAttempts.delete(deliveryKey(sidechatId, latest.messageId))
      deliveryAttempts.delete(deliveryKey(sidechatId, previousMessageId))
      const key = deliveryKey(sidechatId, messageId)
      deliveryAttempts.delete(key)
      deliveryAttempts.set(key, attempt)
      latestDeliveries.set(sidechatId, attempt)
    }

    function matchingDelivery(sidechatId, text, includeReceived = false) {
      if (!text) return undefined
      return [...deliveryAttempts.values()].findLast(attempt => attempt.sidechatId === sidechatId
        && attempt.text === text && (includeReceived || attempt.status !== 'received'))
    }

    function saveDeliveryAttempt(attempt, previousMessageId) {
      rememberDelivery(attempt, previousMessageId)
      try {
        const stored = [...deliveryAttempts.values()].map(item =>
          item.status === 'received' ? { ...item, text: undefined } : item,
        )
        window.sessionStorage.setItem(DELIVERY_KEY, JSON.stringify(stored))
      } catch {}
      notifyDeliveryListeners()
    }

    function previewDelivery(child, childId, selectedText) {
      const text = selectedText.trim()
      if (text === '' || !sidechatWritable(child.sidechatId)) return
      const current = matchingDelivery(child.sidechatId, text)
      if (current !== undefined) {
        openDeliveryDialog(current)
        return
      }
      const target = currentCtx.sessions.list.getSnapshot().byId[child.parentSessionId]
      openDeliveryDialog({
        sidechatId: child.sidechatId, childId, targetSessionId: child.parentSessionId,
        targetTitle: target?.displayTitle || target?.title || '来源主会话',
        messageId: uuid(), text, status: 'preview',
      })
    }

    function openDeliveryDialog(initial) {
      deliveryDialog?.close()
      const dialog = document.createElement('dialog')
      dialog.setAttribute('aria-labelledby', 'dsh-sidechat-delivery-title')
      Object.assign(dialog.style, styles.dialog)
      let attempt = initial
      let closed = false
      let closeButton
      let feedback = ''
      const hints = {
        'not-sent': '回传尚未发出。内容已保留，可以重试。',
        'queued': '等待主会话接收。',
        'unknown': '内容已保留。请核对原消息的状态。',
      }
      const element = (tag, text, style) => {
        const node = document.createElement(tag)
        if (text !== undefined) node.textContent = text
        if (style !== undefined) Object.assign(node.style, style)
        return node
      }
      const button = (label, onClick, style = styles.toolbarButton) => {
        const node = element('button', label, style)
        node.type = 'button'
        node.addEventListener('click', onClick)
        return node
      }
      const render = () => {
        if (closed) return
        const title = element('h2', '发送到主会话', styles.dialogTitle)
        title.id = 'dsh-sidechat-delivery-title'
        const targetTitle = element('strong', attempt.targetTitle ?? '来源主会话', { overflowWrap: 'anywhere' })
        targetTitle.title = attempt.targetSessionId
        const target = element('div', undefined, { display: 'grid', gap: '3px', marginBottom: '12px' })
        target.append(element('span', '目标会话'), targetTitle)
        const busy = sendingDeliveries.has(attempt.sidechatId)
        const state = element('p', busy ? '正在处理…' : deliveryLabels[attempt.status], { margin: '0 0 6px', fontWeight: '600' })
        state.setAttribute('role', 'status')
        const actions = element('div', undefined, styles.dialogActions)
        closeButton = button(attempt.status === 'preview' ? '取消' : '关闭', () => dialog.close())
        closeButton.autofocus = true
        actions.append(closeButton)
        const canSend = (attempt.status === 'preview' || attempt.status === 'not-sent')
          && Boolean(attempt.text) && sidechatWritable(attempt.sidechatId)
        if (canSend || attempt.status === 'queued' || attempt.status === 'unknown') {
          const action = button(
            canSend ? (attempt.status === 'preview' ? '确认发送' : '重试发送') : '核对状态',
            () => void update(canSend),
            canSend ? styles.send : styles.toolbarButton,
          )
          action.disabled = busy
          actions.append(action)
        }
        dialog.replaceChildren(title, target)
        if (busy || attempt.status !== 'preview') dialog.append(state)
        if (attempt.text) {
          dialog.append(element('div', '发送内容'))
          const body = element('pre', '【侧聊回传】\n' + attempt.text, {
            whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 'min(320px, 45vh)',
            overflow: 'auto', padding: '10px', margin: '8px 0', font: 'inherit',
            border: '1px solid var(--dsw-alias-border-l3, #888)', borderRadius: '8px',
          })
          body.tabIndex = 0
          dialog.append(body)
        }
        const retryNote = attempt.status === 'not-sent' ? deliveryRetryNotes.get(attempt.message) : undefined
        const detail = busy ? '' : (feedback || retryNote || (attempt.status === 'preview' && !canSend
          ? '侧聊当前只读，无法发送。' : hints[attempt.status]))
        if (detail) dialog.append(element('p', detail))
        dialog.append(actions)
      }
      const update = async send => {
        if (sendingDeliveries.has(attempt.sidechatId)) return
        if (send && (!['preview', 'not-sent'].includes(attempt.status) || !sidechatWritable(attempt.sidechatId))) return
        sendingDeliveries.add(attempt.sidechatId)
        feedback = ''
        if (send) {
          attempt = { ...attempt, status: 'unknown', message: undefined }
          saveDeliveryAttempt(attempt)
        }
        render()
        try {
          const { messageId, sidechatId, childId, targetSessionId, text } = attempt
          const result = await rpc(send ? 'deliver' : 'deliveryStatus', send
            ? { messageId, sidechatId, childId, targetSessionId, text }
            : { messageId, sidechatId })
          if (result?.targetSessionId === targetSessionId && typeof result.messageId === 'string'
            && Object.hasOwn(deliveryLabels, result.status)) {
            attempt = {
              ...attempt, messageId: result.messageId, status: result.status,
              message: result.status === 'not-sent' && typeof result.message === 'string' ? result.message : undefined,
            }
            saveDeliveryAttempt(attempt, messageId)
          } else {
            feedback = '回传结果尚未确认。内容已保留，请核对状态。'
          }
        } catch (error) {
          feedback = notice(error, '暂时无法核对回传结果。内容已保留，请稍后核对状态。')
        } finally {
          sendingDeliveries.delete(attempt.sidechatId)
          notifyDeliveryListeners()
          render()
          if (!closed && dialog.open) closeButton.focus()
        }
      }
      const unsubscribe = subscribeToDeliveries(() => {
        const latest = deliveryAttempts.get(deliveryKey(attempt.sidechatId, attempt.messageId))
          ?? matchingDelivery(attempt.sidechatId, attempt.text, true)
        if (attempt.status !== 'preview' && latest?.targetSessionId === attempt.targetSessionId) {
          attempt = { ...latest, text: latest.text ?? attempt.text }
        }
        render()
      })
      const unsubscribeLifecycle = subscribeToLifecycle(render)
      dialog.addEventListener('close', () => {
        closed = true
        unsubscribe()
        unsubscribeLifecycle()
        dialog.remove()
        if (deliveryDialog === dialog) deliveryDialog = undefined
      }, { once: true })
      deliveryDialog = dialog
      render()
      document.body.append(dialog)
      dialog.showModal()
      closeButton.focus()
    }

    function useDeliveryAction(sidechatId) {
      const attempt = React.useSyncExternalStore(subscribeToDeliveries, () => latestDeliveries.get(sidechatId))
      if (attempt === undefined) return null
      const status = sendingDeliveries.has(sidechatId) ? '正在处理…' : deliveryLabels[attempt.status]
      return { id: 'delivery', label: `回传 · ${status}`, onClick: () => openDeliveryDialog(attempt) }
    }

    function PendingDraftButton({ sessionId }) {
      const count = React.useSyncExternalStore(subscribeToPending, () => pendingDrafts.get(sessionId)?.length ?? 0)
      if (count === 0) return null
      return h('button', {
        type: 'button', style: styles.composerEntry,
        onClick: () => insertPendingDraftQuotes(sessionId),
      }, `加入草稿 · ${count} 条待处理`)
    }

    function menuButton(label, onClick, disabled = false) {
      return h('button', {
        type: 'button', role: 'menuitem', disabled,
        style: disabled ? { ...styles.menuButton, opacity: 0.5, cursor: 'default' } : styles.menuButton,
        onPointerDown: event => event.preventDefault(),
        onClick,
      }, label)
    }

    function QuoteCard({ text, onRemove }) {
      return h('div', { style: styles.quote, role: 'group', 'aria-label': '引用' },
        h('span', { style: { color: 'var(--dsw-alias-label-secondary, CanvasText)' } }, '引用'),
        h('button', {
          type: 'button', style: styles.toolbarButton, disabled: onRemove === undefined,
          'aria-label': '移除引用', onClick: onRemove,
        }, '移除'),
        h('div', { style: styles.quoteBody }, text),
      )
    }

    function SelectionMenu(props) {
      const text = props.readText()
      if (text === null || text.trim() === '') return null
      const child = childParents.get(props.sessionId)
      const quote = () => {
        props.clearSelection(); props.dismiss()
        insertDraft(props.sessionId, text)
      }
      if (child !== undefined) {
        if (!sidechatWritable(child.sidechatId)) return null
        return h('div', { style: styles.menu, role: 'menu', 'aria-label': '侧聊操作' },
          menuButton('加入当前侧聊输入框', () => {
            const input = followupInputs.get(props.sessionId)
            if (!sidechatWritable(child.sidechatId) || !input?.canQuote()) return
            props.clearSelection(); props.dismiss()
            input.addQuote(text)
          }, followupInputs.get(props.sessionId)?.canQuote() !== true),
          menuButton('加入主会话草稿', () => {
            props.clearSelection(); props.dismiss()
            if (!sidechatWritable(child.sidechatId)) return
            insertDraft(child.parentSessionId, text)
          }),
          menuButton('发送到主会话…', () => {
            props.clearSelection(); props.dismiss()
            previewDelivery(child, props.sessionId, text)
          }),
        )
      }
      return h('div', { style: styles.menu, role: 'menu', 'aria-label': '侧聊操作' },
        menuButton('加入主会话输入框', quote),
        menuButton('引用并新建侧聊', () => {
          props.clearSelection(); props.dismiss()
          openDraft(props.sessionId, text)
        }),
      )
    }

    function OpenButton(props) {
      const session = props.useSession(value => value)
      const [error, setError] = useState('')
      if (!hasSource(props.sessionId, session)) return null
      const openFromCurrent = async () => {
        setError('')
        try {
          openDraft(await resolveSource(props.sessionId))
        } catch (error) {
          setError(notice(error, '暂时无法新建侧聊，请在来源会话中重试。'))
        }
      }
      return h(React.Fragment, null,
        h(PendingDraftButton, { sessionId: props.sessionId }),
        h('button', {
          type: 'button',
          style: styles.composerEntry,
          onClick: () => void openFromCurrent(),
        }, newSidechatLabel),
        error === '' ? null : h('span', { role: 'status', style: styles.error }, error),
      )
    }

    function DraftShell({ draft, onClose, replaceWithChild, visible }) {
      const questionRef = React.useRef(null)
      const autoOpen = React.useRef(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [hasText, setHasText] = useState(String(draft.question ?? '').trim() !== '')
      const [quote, setQuote] = useState(draft.quote ?? '')
      const [contextStatus, setContextStatus] = useState(Object.hasOwn(draft, 'throughSeq') ? 'ready' : 'loading')
      const [createdChild, setCreatedChild] = useState(draft.createdChild ?? null)
      React.useLayoutEffect(() => {
        if (visible && createdChild === null) questionRef.current?.focus({ preventScroll: true })
      }, [visible, createdChild])
      React.useEffect(() => {
        if (contextStatus !== 'loading' || createdChild !== null) return
        let live = true
        captureContext(draft).then(
          () => { if (live) setContextStatus('ready') },
          () => { if (live) setContextStatus('failed') },
        )
        return () => { live = false }
      }, [contextStatus, createdChild, draft])
      const acceptChild = (result, canOpen = true) => {
        rememberChild({ ...result, title: result.title ?? displayTitle(draft.question, '侧边聊天') })
        draft.createdChild = {
          childId: result.childId,
          parentSessionId: result.parentSessionId,
          sidechatId: result.sidechatId,
        }
        persistDrafts()
        autoOpen.current = canOpen
        setCreatedChild(draft.createdChild)
      }
      const openCreated = async () => {
        autoOpen.current = false
        try {
          if (!await replaceWithChild(createdChild)) setError('侧聊已创建。请从来源会话的「侧聊记录」重新打开。')
        } catch {
          setError('侧聊已创建。请从来源会话的「侧聊记录」重新打开。')
        }
      }
      React.useEffect(() => {
        if (visible && createdChild !== null && autoOpen.current) void openCreated()
      }, [visible, createdChild])
      const submit = async () => {
        const question = String(questionRef.current?.value ?? '').trim()
        if (busy || question === '' || contextStatus !== 'ready') return
        setBusy(true); setError('')
        draft.quoteLocked = true
        persistDrafts()
        try {
          const result = await rpc('create', {
            sidechatId: draft.sidechatId,
            sourceSessionId: draft.sourceSessionId,
            quote: draft.quote,
            question,
            title: draft.title ?? '侧聊',
            mode: 'recent',
            throughSeq: draft.throughSeq,
          })
          acceptChild(result)
          setError('')
        } catch (failure) {
          setError(notice(failure, createUnknown))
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
            const sameQuestion = chat.question === currentQuestion
            acceptChild(chat, sameQuestion)
            setError(sameQuestion ? '' : '该侧聊使用了之前的问题。当前问题仍在草稿中。')
            return
          }
          if (chat?.status === 'promoted' || typeof result?.promotedSessionId === 'string') {
            setError('这个侧聊已保存。请从「侧聊记录」打开原侧聊。')
            return
          }
          if (chat?.status === 'create-failed') {
            draft.quoteLocked = false
            persistDrafts()
            setError('侧聊未创建。草稿已保留，可重新发送或新建侧聊。')
            return
          }
          setError(createUnknown)
        } catch (failure) {
          setError(notice(failure, '暂时无法核对创建结果。草稿已保留，请稍后核对创建状态。'))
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
          const nextId = openDraft(sourceSessionId, quote)
          const next = drafts.get(nextId)
          if (next !== undefined) {
            next.question = currentQuestion
            persistDrafts()
          }
          drafts.delete(draft.sidechatId)
          persistDrafts()
          try { onClose?.() } catch {}
        } catch (failure) {
          setError(notice(failure, '暂时无法确认草稿是否已放弃。内容已保留，请核对创建状态。'))
        } finally {
          setBusy(false)
        }
      }
      if (createdChild !== null) {
        return h('div', { style: styles.draftChat },
          h('div', { style: styles.draftBody },
            h('div', { style: styles.draftEmpty }, '侧聊已创建'),
            error === '' ? null : h('div', { role: 'status', style: styles.error }, error),
          ),
          h('div', { style: styles.draftFooter },
            h('button', { type: 'button', style: styles.send, onClick: openCreated }, '打开侧聊'),
          ),
        )
      }
      return h('div', { style: styles.draftChat },
        h('div', { style: styles.draftBody },
          h('div', { style: styles.draftEmpty },
            contextStatus === 'loading' ? '正在读取主会话…'
              : contextStatus === 'failed' ? '暂时无法读取主会话。'
                : draft.throughSeq === null ? '主会话暂无已完成的轮次。'
                  : '参考新建时主会话最近一轮已完成对话。'),
          contextStatus !== 'failed' ? null : h('button', {
            type: 'button', style: styles.toolbarButton, onClick: () => setContextStatus('loading'),
          }, '重新读取主会话'),
          error === '' ? null : h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: styles.error }, error),
            h('button', { type: 'button', style: styles.toolbarButton, disabled: busy, onClick: () => void retryDraft() }, '核对创建状态'),
            h('button', { type: 'button', style: styles.toolbarButton, disabled: busy, onClick: () => void abandonDraft() }, '放弃并新建'),
          ),
        ),
        h('div', { style: styles.draftComposer },
          quote === '' ? null : h(QuoteCard, { text: quote, onRemove: busy || draft.quoteLocked ? undefined : () => {
            if (draft.quoteLocked) return
            draft.quote = ''
            setQuote('')
            persistDrafts()
            questionRef.current?.focus({ preventScroll: true })
          } }),
          h('textarea', {
            ref: questionRef,
            style: styles.draftInput,
            defaultValue: draft.question ?? '',
            disabled: busy,
            autoFocus: true,
            'aria-label': '侧聊问题',
            placeholder: '基于主会话提问',
            onInput: event => {
              draft.question = event.target.value
              setHasText(event.target.value.trim() !== '')
              persistDrafts()
            },
            onKeyDown: event => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit() }
            },
          }),
          h('div', { style: { ...styles.draftFooter, justifyContent: 'flex-end' } },
            h('button', {
              type: 'button', style: { ...styles.send, opacity: busy || !hasText || contextStatus !== 'ready' ? 0.5 : 1 },
              disabled: busy || !hasText || contextStatus !== 'ready', onClick: () => void submit(),
            }, busy ? '正在发送…' : '发送问题'),
          ),
        ),
      )
    }

    const toolbarActionStyle = { ...styles.toolbarButton, ...styles.toolbarAction, justifyContent: 'center' }

    function newSidechatAction(parentId, replaceTab) {
      return {
        id: 'new', label: newSidechatLabel,
        onClick: () => openDraft(parentId, '', replaceTab === undefined ? undefined : { replaceTab }),
      }
    }

    function actionButton({ id, label, onClick, disabled }, beforeAction) {
      return h('button', {
        key: id, type: 'button', style: toolbarActionStyle, disabled,
        onClick: event => onClick(beforeAction === undefined ? event.currentTarget : beforeAction()),
      }, label)
    }

    function OverflowActions({ actions }) {
      const details = React.useRef(null)
      const trigger = React.useRef(null)
      const closeAndFocus = () => {
        details.current.open = false
        trigger.current.focus()
        return trigger.current
      }
      return h('details', {
        ref: details,
        style: { flex: 'none' },
        onBlur: event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
        },
        onKeyDown: event => {
          if (event.key !== 'Escape' || !details.current.open) return
          event.preventDefault()
          event.stopPropagation()
          closeAndFocus()
        },
      },
        h('summary', { ref: trigger, style: { ...toolbarActionStyle, display: 'flex', listStyle: 'none' } }, '更多操作'),
        h('div', {
          style: {
            position: 'absolute', insetInlineEnd: 10, top: 'calc(100% + 4px)', zIndex: 2,
            ...styles.menu, boxSizing: 'border-box', width: 'max-content', maxWidth: 'calc(100% - 20px)',
            maxHeight: 'min(16rem, 45dvh)', overflow: 'auto', alignItems: 'stretch', flexDirection: 'column', flexWrap: 'nowrap',
          },
        }, actions.map(action => actionButton(action, closeAndFocus))),
      )
    }

    function SidechatActionRow({ actions, primaryCount = actions.length }) {
      const row = React.useRef(null)
      const widths = React.useRef(null)
      const [inlineCount, setInlineCount] = useState(null)
      const labelKey = actions.map(action => action.label).join('\0')
      React.useLayoutEffect(() => {
        const fit = () => {
          const available = row.current?.getBoundingClientRect().width ?? 0
          if (available === 0 || widths.current === null) return
          const [more, ...items] = Array.from(widths.current.children, item => item.getBoundingClientRect().width)
          const gap = 6
          const required = (count, width) => count * width + Math.max(0, count - 1) * gap
          if (required(items.length, Math.max(0, ...items)) <= available) {
            setInlineCount(null)
            return
          }
          let width = more
          let count = 0
          for (const item of items.slice(0, primaryCount)) {
            width = Math.max(width, item)
            if (required(count + 2, width) > available) break
            count += 1
          }
          setInlineCount(count)
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(row.current)
        observer.observe(widths.current)
        return () => observer.disconnect()
      }, [labelKey, primaryCount])
      const count = inlineCount === null ? actions.length : Math.min(inlineCount, actions.length)
      return h('div', { className: 'dsh-sidechat-actions', style: { ...styles.toolbar, position: 'relative' }, role: 'group', 'aria-label': '侧聊操作' },
        h('div', { ref: row, style: { width: '100%', minWidth: 0 } },
          h('div', { style: { display: 'grid', width: 'max-content', maxWidth: '100%', gridAutoFlow: 'column', gridAutoColumns: '1fr', gap: 6 } },
            ...actions.slice(0, count).map(action => actionButton(action)),
            count < actions.length ? h(OverflowActions, { actions: actions.slice(count) }) : null,
          ),
        ),
        h('div', { 'aria-hidden': 'true', style: { position: 'absolute', insetInlineStart: 0, inlineSize: 0, blockSize: 0, overflow: 'hidden', visibility: 'hidden' } },
          h('div', { ref: widths, style: { display: 'flex', width: 'max-content' } },
            h('span', { style: toolbarActionStyle }, '更多操作'), actions.map(action =>
              h('span', { key: action.id, style: toolbarActionStyle }, action.label))),
        ),
      )
    }

    function SidechatTabTitle({ useTabInfo }) {
      const info = useTabInfo()
      const parsed = parseAddress(info.tab.contentId)
      const title = parsed?.kind === 'child'
        ? childTitles.get(parsed.childId) ?? '侧聊'
        : info.tab.title
      return h('span', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' } },
        h('span', { style: { display: 'inline-flex', flex: 'none' }, 'aria-hidden': 'true' },
          h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: 'M4 5.5h16v10.5H9l-5 4V5.5z' }),
            h('circle', { cx: 9, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 12, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: 15, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
          ),
        ),
        h('span', { title, style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
      )
    }

    function SidechatGuideEntry(props) {
      const info = props.useTabInfo()
      const session = props.useSession(value => value)
      const [hover, setHover] = useState(false)
      if (!hasSource(props.sessionId, session)) return null
      const open = () => {
        openDraft(props.sessionId, '', { replaceTab: info.tab.id })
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
        h('span', { style: { overflow: 'hidden', fontSize: 14, lineHeight: 1.4, whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, newSidechatLabel),
      )
    }

    function SourceHistoryButton({ sessionId, useSession }) {
      const session = useSession(value => value)
      if (!hasSource(sessionId, session) || session.subagent != null) return null
      return h('button', {
        type: 'button',
        style: styles.composerEntry,
        onClick: () => openSourceResource(sessionId, historyAddress(sessionId)),
      }, historyLabel)
    }

    function CloseNotice({ sessionId }) {
      const visible = React.useSyncExternalStore(subscribeToCloseNotice, () => closeNoticeSource === sessionId)
      if (!visible) return null
      return h('div', { role: 'group', 'aria-label': '侧聊关闭提示', style: styles.closeNotice },
        h('span', { role: 'status' }, '侧聊记录已保留'),
        h('button', {
          type: 'button', style: styles.toolbarButton,
          onClick: () => openSourceResource(sessionId, historyAddress(sessionId)),
        }, historyLabel),
        h('button', {
          type: 'button', style: { ...styles.composerEntry, marginLeft: 'auto' },
          'aria-label': '关闭保留提示', onClick: () => setCloseNotice(null),
        }, '×'),
      )
    }

    function SourceHistory({ parentId, tab }) {
      const [chats, setChats] = useState(null)
      const [error, setError] = useState('')
      const [refresh, setRefresh] = useState(0)
      React.useEffect(() => {
        if (!tab.visible) return
        let live = true
        setError('')
        rpc('listSource', { sourceSessionId: parentId }).then(
          result => {
            if (!live) return
            if (Array.isArray(result?.chats)) setChats(result.chats)
            else setError('暂时无法读取侧聊记录，请重试。')
          },
          error => { if (live) setError(notice(error, '暂时无法读取侧聊记录，请重试。')) },
        )
        return () => { live = false }
      }, [parentId, tab.visible, refresh])
      const open = address => {
        try {
          if (openSourceResource(parentId, address, { replaceTab: tab.id })) return
        } catch {}
        setError('侧聊暂时无法打开，请重试')
      }
      const persisted = chats ?? []
      const canOpenChild = chat => typeof chat.childId === 'string' && chat.childId.trim() !== ''
        && ['child', 'promoting', 'promoted'].includes(chat.status)
      const visibleDrafts = [...drafts.values()].filter(draft =>
        draft.sourceSessionId === parentId && (draft.question?.trim() || draft.quote)
        && !persisted.some(chat => chat.sidechatId === draft.sidechatId && canOpenChild(chat)),
      )
      const rows = persisted.filter(chat => !visibleDrafts.some(draft => draft.sidechatId === chat.sidechatId))
      const archived = rows.filter(chat => chat.lifecycle === 'archived')
      const renderRow = chat => {
        const canOpen = canOpenChild(chat)
        return h('button', {
          key: chat.sidechatId, type: 'button', style: styles.guideCard, disabled: !canOpen,
          onClick: () => {
            rememberChild(chat)
            open(childAddress(chat.childId, parentId, chat.sidechatId))
          },
        },
        h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, chat.title),
        h('span', null, !canOpen ? '创建待确认' : chat.lifecycle === 'archived' ? '查看归档' : '打开侧聊'),
        )
      }
      return h('div', { style: styles.tab },
        h('div', { style: { padding: 12, overflow: 'auto', display: 'grid', gap: 8 } },
          error !== '' ? h('div', { role: 'status', style: styles.row },
            h('span', { style: styles.error }, error),
            h('button', { type: 'button', style: styles.toolbarButton, onClick: () => setRefresh(refresh + 1) }, '重试'),
          ) : null,
          error === '' && chats === null ? h('div', { role: 'status', style: styles.statusLine }, '正在读取侧聊记录…') : null,
          chats !== null && rows.length === 0 && visibleDrafts.length === 0
            ? h('div', { style: styles.statusLine }, '此主会话暂无侧聊。') : null,
          ...visibleDrafts.map(draft => h('button', {
            key: draft.sidechatId, type: 'button', style: styles.guideCard,
            onClick: () => open(draftAddress(draft.sidechatId)),
          }, h('span', { style: { flex: 1 } }, draft.title), h('span', null, '草稿'))),
          ...rows.filter(chat => chat.lifecycle !== 'archived').map(renderRow),
          archived.length === 0 ? null : h('details', null,
            h('summary', { style: { ...styles.statusLine, cursor: 'pointer' } }, `已归档侧聊（${archived.length}）`),
            h('div', { style: { display: 'grid', gap: 8, paddingTop: 8 } }, archived.map(renderRow)),
          ),
        ),
      )
    }

    function snapshotRange(snapshot) {
      if (!Number.isSafeInteger(snapshot?.completedTurns) || snapshot.completedTurns < 1) return ''
      return `前 ${snapshot.completedTurns} 个已完成轮次`
    }

    function restoreActionFocus(trigger) {
      window.requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true })
      })
    }

    function LifecycleConfirmation({ onClose, onConfirm }) {
      const dialog = React.useRef(null)
      const cancel = React.useRef(null)
      const title = '结束并归档侧聊'
      React.useLayoutEffect(() => {
        const modal = dialog.current
        modal.showModal()
        cancel.current.focus()
        return () => { if (modal.open) modal.close() }
      }, [])
      return h('dialog', { ref: dialog, 'aria-label': title, style: styles.dialog, onClose },
        h('h2', { style: styles.dialogTitle }, title),
        h('p', null, '结束会停止当前回答，并清理尚未执行的侧聊追问。已有记录会保留。归档后只能查看，恢复原侧聊后可继续追问。'),
        h('div', { style: styles.dialogActions },
          h('button', {
            type: 'button', ref: cancel, style: styles.toolbarButton,
            onClick: () => dialog.current.close(),
          }, '取消'),
          h('button', { type: 'button', style: styles.send, onClick: onConfirm }, '确认结束并归档'),
        ),
      )
    }

    function useLifecycleActions(value, running, visible) {
      const state = useLifecycle(value.sidechatId)
      const [confirmEnd, setConfirmEnd] = useState(false)
      const archiveTrigger = React.useRef(null)
      React.useEffect(() => {
        if (!visible) return
        void requestLifecycle(value)
        if (!running) return
        const timer = window.setInterval(() => void requestLifecycle(value), 1500)
        return () => window.clearInterval(timer)
      }, [value, visible, running])
      const record = state?.record
      const changing = changingLifecycle(state)
      const available = record?.sourceState === 'active'
      const confirm = () => {
        const current = lifecycles.get(value.sidechatId)?.record
        setConfirmEnd(false)
        if (current?.sourceState === 'active' && ['active', 'ending'].includes(current.lifecycle)) {
          void requestLifecycle(value, 'endSidechat', { confirm: true })
        }
      }
      const sourceMessage = {
        archived: '来源会话已归档。请先恢复来源会话。',
        missing: '来源会话不存在，侧聊只能查看。',
        unknown: '暂时无法核对来源会话。',
      }[record?.sourceState]
      const isActive = lifecycleWritable(state)
      const isArchived = record?.lifecycle === 'archived'
      const isPending = Object.hasOwn(lifecycleNextSteps, record?.lifecycle)
      const stateLabel = record === undefined && !state?.error ? '正在核对侧聊状态…' : lifecycleLabels[record?.lifecycle]
      const outcome = record?.lifecycle === 'active' ? lifecycleOutcomes.get(record.lifecycleReason) : undefined
      const busyLabel = {
        stopTurn: '正在停止本轮…', endSidechat: '正在结束并归档…', restoreSidechat: '正在恢复侧聊…',
      }[state?.pending]
      const status = busyLabel || [stateLabel, sourceMessage, lifecycleNextSteps[record?.lifecycle], outcome, state?.error]
        .filter(Boolean).join(' ')
      const showRecheck = !changing && (Boolean(state?.error) || isPending || Boolean(sourceMessage))
      const endLabel = isActive ? '结束并归档' : !changing && available && record?.lifecycle === 'ending'
        ? '继续结束并归档' : null
      const actions = [
        endLabel === null ? null : { id: 'archive', label: endLabel, onClick: trigger => {
          archiveTrigger.current = trigger
          setConfirmEnd(true)
        } },
        isActive && running ? {
          id: 'stop', label: '停止本轮', disabled: !Number.isSafeInteger(record.stopTurnSeq),
          onClick: () => {
            if (Number.isSafeInteger(record.stopTurnSeq)) void requestLifecycle(value, 'stopTurn', { turnSeq: record.stopTurnSeq })
          },
        } : null,
        isArchived ? { id: 'restore', label: '恢复侧聊', disabled: changing || !available,
          onClick: () => void requestLifecycle(value, 'restoreSidechat') } : null,
        showRecheck ? { id: 'recheck', label: '核对状态', disabled: Boolean(state?.pending),
          onClick: () => void requestLifecycle(value) } : null,
      ]
      const retention = isArchived ? '归档会保留记录。侧聊插件暂不支持单独永久删除侧聊。' : ''
      return {
        writable: isActive, actions, notes: [status, retention],
        confirmation: confirmEnd ? h(LifecycleConfirmation, { onClose: () => {
          setConfirmEnd(false)
          restoreActionFocus(archiveTrigger.current)
        }, onConfirm: confirm }) : null,
      }
    }

    function workspaceLabel(preview) {
      return preview.workspaceName
        ?? preview.workspaces?.find(workspace => workspace.id === preview.workspaceId)?.name
        ?? preview.workspaceId
        ?? '原目标工作区'
    }

    function SnapshotSaveDialog({ preview, busy, message, onConfirm, onRefresh, onClose }) {
      const dialog = React.useRef(null)
      const cancel = React.useRef(null)
      const [target, setTarget] = useState(preview.workspaceId ?? '')
      React.useLayoutEffect(() => {
        const modal = dialog.current
        modal.showModal()
        cancel.current.focus()
        return () => { if (modal.open) modal.close() }
      }, [])
      const isReady = preview.status === 'ready'
      const isPending = preview.status === 'pending'
      const workspaces = preview.workspaces ?? []
      const selected = workspaces.find(workspace => workspace.id === target && workspace.available !== false)
      const range = snapshotRange(preview.snapshot)
      const canConfirm = isPending || (selected !== undefined && range !== '' && Number.isSafeInteger(preview.snapshot.throughSeq))
      const detail = isPending ? '保存结果待确认。原保存记录会保留，请核对并恢复保存。'
        : preview.status === 'not-ready' ? '暂时没有可保存的轮次。侧聊记录会保留，请等回答完成后重新检查。'
          : !workspaces.some(workspace => workspace.available !== false)
            ? '暂无可用的目标工作区。侧聊记录会保留，请恢复或添加工作区后重新打开保存。' : ''
      return h('dialog', {
        ref: dialog, 'aria-label': '保存为独立会话', onClose,
        style: styles.dialog,
      },
        h('h2', { style: styles.dialogTitle }, isPending ? '核对保存' : '保存为独立会话'),
        isReady ? h('label', { style: { display: 'grid', gap: 6 } },
          '目标工作区',
          h('select', {
            value: target, disabled: busy,
            style: { ...styles.select, maxWidth: '100%' },
            onChange: event => setTarget(event.target.value),
          },
            h('option', { value: '', disabled: true }, '选择目标工作区'),
            ...workspaces.map(workspace => h('option', {
              key: workspace.id, value: workspace.id, disabled: workspace.available === false,
            }, workspace.name ?? workspace.id)),
          ),
          selected?.path ? h('small', { style: { overflowWrap: 'anywhere' } }, selected.path) : null,
        ) : isPending ? h('p', null, '目标工作区　', workspaceLabel(preview)) : null,
        range !== '' ? h('p', null, '快照范围　', range) : isPending ? h('p', null, '旧保存记录未记录快照范围。') : null,
        isReady ? h('p', null, '接下来的追问留在原侧聊。') : null,
        isPending ? h('p', null, '核对原保存记录中的独立会话。') : null,
        h('div', { role: 'status', style: { ...styles.statusLine, padding: '4px 0' } },
          busy ? '正在处理保存…' : (message || detail),
        ),
        h('div', { style: styles.dialogActions },
          h('button', { type: 'button', ref: cancel, style: styles.toolbarButton, onClick: () => dialog.current.close() }, '取消'),
          isReady || isPending ? h('button', {
            type: 'button', style: styles.send, disabled: busy || !canConfirm,
            onClick: () => onConfirm(isPending ? preview.workspaceId : target),
          }, isPending ? '核对并恢复保存' : '确认保存') : h('button', {
            type: 'button', style: styles.toolbarButton, disabled: busy, onClick: onRefresh,
          }, '重新检查'),
        ),
      )
    }

    function ChildToolbar({ value, running = false, visible, resultsAvailable = true }) {
      const lifecycle = useLifecycleActions(value, running, visible)
      const delivery = useDeliveryAction(value.sidechatId)
      const writable = resultsAvailable && lifecycle.writable
      const [overview, setOverview] = useState(null)
      const [preview, setPreview] = useState(null)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const working = React.useRef(false)
      const previewSeq = React.useRef(0)
      const saveTrigger = React.useRef(null)
      const readPreview = async () => {
        const seq = ++previewSeq.current
        const result = await rpc('promotePreview', { sidechatId: value.sidechatId })
        if (!['ready', 'pending', 'saved', 'not-ready'].includes(result?.status)) throw new Error('Invalid sidechat save preview')
        if (seq === previewSeq.current) setOverview(result)
        return result
      }
      React.useEffect(() => {
        if (!resultsAvailable) return
        void readPreview().catch(() => {})
        return () => { previewSeq.current += 1 }
      }, [value.sidechatId, resultsAvailable])
      React.useEffect(() => {
        if (!writable) setPreview(null)
      }, [writable])
      const run = async (task, onFailure) => {
        if (working.current) return
        working.current = true
        setBusy(true); setMessage('')
        try { await task() } catch (error) {
          setMessage(notice(error, onFailure))
        } finally {
          working.current = false
          setBusy(false)
        }
      }
      const showPreview = () => run(async () => {
        if (!sidechatWritable(value.sidechatId)) return
        const result = await readPreview()
        setPreview(result.status === 'saved' ? null : result)
      }, '暂时无法读取可保存的轮次。侧聊记录会保留，请重新检查。')
      const save = workspaceId => run(async () => {
        if (!sidechatWritable(value.sidechatId)) return
        try {
          const result = await rpc('promote', {
            sidechatId: value.sidechatId,
            ...(typeof workspaceId === 'string' ? { workspaceId } : {}),
            ...(preview.snapshot === null ? {} : { throughSeq: preview.snapshot.throughSeq }),
          })
          if (typeof result?.promotedSessionId !== 'string') throw new Error('Invalid sidechat save response')
          setOverview({ ...preview, ...result, status: 'saved' })
          setPreview(null)
        } catch (error) {
          const updated = await readPreview().catch(() => undefined)
          if (updated?.status === 'saved') {
            setPreview(null)
            return
          }
          if (updated?.status === 'pending') setPreview(current => current === null ? null : updated)
          throw error
        }
      }, '保存结果尚未确认。侧聊记录会保留，请核对原保存结果。')
      const saved = resultsAvailable && overview?.status === 'saved' && typeof overview.promotedSessionId === 'string'
      const openSaved = async () => {
        try {
          await currentCtx.uiWorkspace.openSession(overview.promotedSessionId)
          setMessage('')
        } catch (error) {
          console.warn('[sidechat] Could not open saved session', error)
          setMessage('暂时无法打开独立会话。已保存的记录会保留，请从目标工作区重试。')
        }
      }
      const range = saved ? snapshotRange(overview.snapshot) : ''
      const snapshotAction = saved ? { id: 'snapshot', label: '打开独立会话', onClick: openSaved }
        : writable ? { id: 'snapshot', label: overview?.status === 'pending' ? '核对保存' : '保存为独立会话',
          disabled: busy, onClick: trigger => {
            saveTrigger.current = trigger
            void showPreview()
          } } : null
      const primary = [newSidechatAction(value.parentId), snapshotAction].filter(Boolean)
      const actions = [...primary, ...lifecycle.actions, resultsAvailable ? delivery : null].filter(Boolean)
      const saveDialogOpen = preview !== null && writable
      const savedStatus = saved ? `已保存至 ${workspaceLabel(overview)}` + (range === '' ? '' : ` · ${range}`) : ''
      const status = [savedStatus, ...lifecycle.notes, saveDialogOpen ? '' : message].filter(Boolean).join(' ')
      return h(React.Fragment, null,
        h(SidechatActionRow, { actions, primaryCount: primary.length }),
        status === '' ? null : h('div', { style: { ...styles.statusLine, overflowWrap: 'anywhere' }, role: 'status' }, status),
        saveDialogOpen ? h(SnapshotSaveDialog, {
          key: preview.status + ':' + preview.workspaceId + ':' + preview.snapshot?.throughSeq,
          preview, busy, message, onConfirm: workspaceId => void save(workspaceId),
          onRefresh: () => void showPreview(), onClose: () => {
            setPreview(null)
            restoreActionFocus(saveTrigger.current)
          },
        }) : null,
        lifecycle.confirmation,
      )
    }

    function FixedChatConversationView(props) {
      return props.renderSlot('conversation.session', { view: 'chat' })
    }

    function FollowupComposer({ child, childId, running, visible }) {
      const key = 'dsh-sidechat:followup:' + window.location.origin + ':' + child.sidechatId
      const [draft, setDraft] = useState(() => {
        try {
          const stored = JSON.parse(window.sessionStorage.getItem(key) ?? 'null')
          if (typeof stored?.question === 'string') {
            const quotes = Array.isArray(stored.quotes)
              ? stored.quotes.filter(quote => typeof quote === 'string' && quote.trim() !== '') : []
            return { ...stored, quotes }
          }
        } catch {}
        return { question: '' }
      })
      const [busy, setBusy] = useState(false)
      const [feedback, setFeedback] = useState('')
      const sending = React.useRef(false)
      const inputRef = React.useRef(null)
      const draftRef = React.useRef(draft)
      const saveDraft = value => {
        draftRef.current = value
        setDraft(value)
        try { window.sessionStorage.setItem(key, JSON.stringify(value)) } catch {}
      }
      const focusInput = () => inputRef.current?.focus({ preventScroll: true })
      React.useLayoutEffect(() => {
        if (!visible) return
        const input = {
          canQuote: () => !sending.current && draftRef.current.requestId === undefined,
          addQuote(text) {
            const current = draftRef.current
            const quote = text.replace(/\r\n?/g, '\n').trim()
            const quotes = current.quotes ?? []
            if (!quotes.includes(quote)) saveDraft({ ...current, quotes: [...quotes, quote] })
            setFeedback('已加入当前侧聊输入框（未发送）')
            focusInput()
          },
        }
        followupInputs.set(childId, input)
        return () => { if (followupInputs.get(childId) === input) followupInputs.delete(childId) }
      }, [childId, key, visible])
      const submit = async () => {
        const current = draftRef.current
        const question = current.question.trim()
        if (sending.current || question === '' || !sidechatWritable(child.sidechatId)) return
        sending.current = true
        setBusy(true)
        setFeedback('')
        const checkOnly = current.requestId !== undefined
        const requestId = current.requestId ?? uuid()
        const quoted = (current.quotes ?? []).map(text => text.split('\n').map(line => `> ${line}`).join('\n'))
        if (!checkOnly) saveDraft({ ...current, requestId })
        try {
          const result = await rpc('followup', {
            sidechatId: child.sidechatId, sourceSessionId: child.parentSessionId, childId,
            question: [...quoted, question].join('\n\n'), requestId, checkOnly,
          })
          if (result.status === 'accepted') {
            saveDraft({ question: '' })
            setFeedback('已提交到侧聊')
          } else if (result.status === 'not-submitted') {
            saveDraft({ question: current.question, quotes: current.quotes })
            setFeedback(followupRetryNotes.get(result.message) ?? '追问尚未提交。问题已保留，可以重新发送。')
          } else {
            setFeedback('追问提交待确认。问题已保留，请核对提交状态。')
          }
        } catch (error) {
          setFeedback(notice(error, '暂时无法确认追问是否提交。问题已保留，请核对提交状态。'))
        } finally {
          sending.current = false
          setBusy(false)
        }
      }
      const checkOnly = draft.requestId !== undefined
      const status = feedback || (checkOnly ? '追问状态待确认' : running ? '侧聊正在回答…' : '')
      const disabled = busy || draft.question.trim() === ''
      return h('form', {
        className: 'dsh-sidechat-followup',
        style: { ...styles.draftComposer, flex: 'none', minWidth: 0 },
        onSubmit: event => { event.preventDefault(); void submit() },
      },
        draft.quotes?.length ? h('div', {
          style: { display: 'grid', gap: 8, maxBlockSize: 'min(10rem, 22dvh)', overflowY: 'auto' },
        }, draft.quotes.map(text => h(QuoteCard, { key: text, text,
          onRemove: busy || checkOnly ? undefined : () => {
            const current = draftRef.current
            if (sending.current || current.requestId !== undefined) return
            saveDraft({ ...current, quotes: (current.quotes ?? []).filter(value => value !== text) })
            setFeedback('')
            focusInput()
          },
        }))) : null,
        h('textarea', {
          ref: inputRef, className: 'dsh-sidechat-followup-input', rows: 1,
          style: styles.followupInput, value: draft.question, disabled: busy, readOnly: checkOnly,
          placeholder: '在当前侧聊中继续追问', 'aria-label': '在当前侧聊中继续追问',
          onChange: event => saveDraft({ ...draftRef.current, question: event.target.value }),
          onKeyDown: event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              void submit()
            }
          },
        }),
        h('div', { style: styles.draftFooter },
          h('span', {
            role: 'status',
            style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
          }, status),
          h('button', {
            type: 'submit', disabled,
            style: { ...styles.send, opacity: disabled ? 0.5 : 1 },
          }, busy ? '正在处理…' : checkOnly ? '核对提交状态' : '发送追问'),
        ),
      )
    }

    function ConversationSlotPanel({ sessionId, useSession, useConversation, useSessions, renderFactorySlot, visible }) {
      const session = useSession(value => value)
      const conversation = useConversation(value => value)
      const child = childParents.get(sessionId)
      const identity = React.useMemo(() => child === undefined ? undefined : {
        sidechatId: child.sidechatId, childId: sessionId, parentId: child.parentSessionId,
      }, [child, sessionId])
      const state = useLifecycle(child?.sidechatId)
      const active = conversation.activeTargets.size > 0
        || (!session.blank && !session.awaitingFirstTurn)
        || session.running
      const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
      const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
      const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
      const phase = settling ? 'settling' : hero ? 'hero' : 'active'
      // rc.5 may restore a settled child with delivery to the parent. Keep the
      // native transcript and disable the Composer for this child.
      React.useLayoutEffect(() => {
        const blocks = currentCtx.sessions.scope(sessionId)?.get('conversation')?.blocks
        if (blocks === undefined) return
        const store = blocks.storeFor(sessionId)
        const block = { reason: '请使用侧聊追问输入框' }
        const ensureBlock = () => {
          if (store.getSnapshot() === undefined) blocks.set(sessionId, block)
        }
        const unsubscribe = store.subscribe(ensureBlock)
        ensureBlock()
        return () => {
          unsubscribe()
          if (store.getSnapshot() === block) blocks.set(sessionId, undefined)
        }
      }, [sessionId])
      const content = renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
        slots: { views: FixedChatConversationView },
      })
      return h('div', {
        className: 'dsh-sidechat-history-view',
        style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 },
      },
        h('style', null, `
          .dsh-sidechat-history-view [data-conversation-region="composer"] { display: none; }
          .dsh-sidechat-followup:has(.dsh-sidechat-followup-input:focus-visible) {
            outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, Highlight);
            outline-offset: 2px;
          }
          .dsh-sidechat-followup-input:focus { outline: none; }
          .dsh-sidechat-followup-input::placeholder {
            opacity: 1;
            color: var(--dsw-alias-label-tertiary, GrayText);
          }
        `),
        identity === undefined ? null : h(ChildToolbar, { value: identity, running: session.running, visible }),
        h('div', { style: { display: 'flex', flex: 1, minHeight: 0 } }, content),
        child === undefined || !lifecycleWritable(state) ? null : h(FollowupComposer, {
          key: child.sidechatId, child, childId: sessionId, running: session.running, visible,
        }),
      )
    }

    function SidechatTab({ useResource, useTabInfo, SessionProvider, renderSlot }) {
      const info = useTabInfo()
      const currentTab = React.useRef(info.tab)
      currentTab.current = info.tab
      React.useEffect(() => () => { currentTab.current = null }, [])
      const resource = useResource(info.tab.contentId)
      const value = resource?.value
      const closeTab = () => { try { info.tab.actions?.close?.() } catch {} }
      const pane = (...body) => h('div', { style: styles.tab }, ...body)
      if (value === undefined) {
        return h('div', { style: { padding: 16, color: 'var(--dsw-alias-label-secondary, #6b6b66)', fontSize: 13 } }, '侧聊加载中…')
      }
      if (value.kind === 'missing') {
        return h('div', { style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
          h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b6b66)' } }, '这个侧聊草稿已失效（页面已刷新）。请使用标签栏的关闭按钮，再重新打开侧聊。'),
        )
      }
      if (value.kind === 'draft') {
        return pane(h(SidechatActionRow, { actions: [newSidechatAction(value.sourceSessionId)] }), h(DraftShell, {
          draft: value, onClose: closeTab, visible: info.tab.visible,
          replaceWithChild: async child => {
            const reference = currentCtx.sessions.retain({
              parentSessionId: child.parentSessionId, childSessionId: child.childId, mode: 'continuable',
            }, { source: 'sidechat', signal: info.tab.signal })
            try {
              const binding = await reference.ready
              if (binding.session.getSnapshot().openState !== 'open' || currentTab.current?.visible !== true) return false
              return openSourceResource(
                child.parentSessionId,
                childAddress(child.childId, child.parentSessionId, child.sidechatId),
                { replaceTab: info.tab.id },
              )
            } finally {
              reference.release()
            }
          },
        }))
      }
      if (value.kind === 'history') {
        return pane(h(SidechatActionRow, { actions: [newSidechatAction(value.parentId, info.tab.id)] }),
          h(SourceHistory, { parentId: value.parentId, tab: info.tab }))
      }
      if (value.kind === 'unavailable') {
        return pane(
          h(ChildToolbar, { value, visible: info.tab.visible, resultsAvailable: false }),
          h('div', { style: styles.statusLine, role: 'status' },
            '暂时无法读取侧聊正文。请关闭标签后，从来源会话的「侧聊记录」重试。',
          ),
        )
      }
      return pane(
        h('div', { style: styles.conversation },
          h('div', { style: { position: 'absolute', inset: 0, display: 'flex', minWidth: 0, minHeight: 0 } },
            h(SessionProvider, { session: value.reference }, renderSlot('sidechat.chat.conversation', { visible: info.tab.visible })),
          ),
        ),
      )
    }

    function apply(ctx) {
      currentCtx = ctx
      ctx.effect(() => () => deliveryDialog?.close(), 'sidechat: delivery confirmation')
      ctx.effect(() => ctx.resources.register({
        protocol: 'sidechat',
        async *open(address, { signal }) {
          const parsed = parseAddress(address)
          if (parsed === undefined) {
            console.warn('[sidechat] Invalid sidechat address')
            throw new Error('暂时无法打开侧聊。请关闭标签，并从来源会话的「侧聊记录」重试。')
          }
          if (parsed.kind === 'history') {
            yield { ok: true, value: parsed }
            await waitForAbort(signal)
            return
          }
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
          let reference
          const unavailable = {
            kind: 'unavailable', childId: parsed.childId, parentId: parsed.parent, sidechatId: parsed.sidechatId,
          }
          try {
            reference = ctx.sessions.retain({
              parentSessionId: parsed.parent,
              childSessionId: parsed.childId,
              mode: 'continuable',
            }, { source: 'sidechat', signal })
            childParents.set(parsed.childId, { sidechatId: parsed.sidechatId, parentSessionId: parsed.parent })
            const binding = await reference.ready
            if (binding.session.getSnapshot().openState !== 'open') {
              yield { ok: true, value: unavailable }
              await waitForAbort(signal)
              return
            }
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
          } catch (error) {
            if (signal.aborted) return
            console.warn('[sidechat] Could not read sidechat session', error)
            yield { ok: true, value: unavailable }
            await waitForAbort(signal)
          } finally {
            reference?.release()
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
        guide: [{ id: 'new', order: 10, title: () => newSidechatLabel }],
        title: address => {
          const parsed = parseAddress(address)
          if (parsed === undefined) return '侧聊'
          if (parsed.kind === 'draft') return drafts.get(parsed.sidechatId)?.title ?? '侧聊'
          if (parsed.kind === 'history') return historyLabel
          return childTitles.get(parsed.childId) ?? '侧聊'
        },
      }), 'sidechat: tab type')

      ctx.effect(() => ctx.sidebarRight.registerCloseHandler('sidechat', (sessionId, tab) => {
        const parsed = parseAddress(tab.contentId)
        if (parsed?.kind === 'child' && parsed.parent === sessionId) {
          setCloseNotice(sessionId)
          return
        }
        if (parsed?.kind !== 'draft') return
        const draft = drafts.get(parsed.sidechatId)
        if (draft !== undefined && !draft.question?.trim() && !draft.quote) {
          drafts.delete(parsed.sidechatId)
          persistDrafts()
        }
      }), 'sidechat: tab close')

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

      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'sidechat-close-notice',
        order: 100,
      }, CloseNotice)), 'sidechat: close notice')

      ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions',
        id: 'sidechat-history',
        order: 100,
      }, SourceHistoryButton)), 'sidechat: source history')
    }

    return { name: 'dsh-sidechat', inject: ['connection', 'slots', 'sessions', 'uiConversation', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs', 'resources'], apply }
  },
})
