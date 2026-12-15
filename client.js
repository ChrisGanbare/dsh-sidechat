// dsh-sidechat Client half: selection menu, draft tab, native child conversation,
// and backhaul toolbar. Plain React.createElement; no build step.
window.__ModuleLoader__.load({
  id: '@local/dsh-sidechat',
  factory(require) {
    const React = require('react')
    const { Button, IconClockOutlineRegular, IconPaperclipOutlineRegular, IconPlusOutlineMedium,
      IconCompactOutlineRegular, IconDataOutlineRegular, IconDownloadOutlineRegular,
      Menu, MenuItemButton, Tooltip } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const { useState } = React

    const drafts = new Map()
    const childParents = new Map()
    const firstReceipts = new Map()
    const childTitles = new Map()
    const followupInputs = new Map()
    const pendingDrafts = new Map()
    const draftNotices = new Map()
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
            childTitles.set(item[0], displayTitle(item[1], '侧边聊天'))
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
    const newSidechatLabel = '新建侧边聊天'
    const historyLabel = '侧边聊天记录'
    const deliveryLabels = {
      'not-sent': '未发出', 'queued': '已入队',
      'received': '主会话已收到', 'unknown': '结果未知',
    }
    const followupRetryNotes = new Map([
      ['追问尚未提交。问题已保留，请先打开来源会话。', '追问尚未提交。问题已保留，请先打开来源会话。'],
      ['侧聊正在关闭，追问尚未提交。请重新打开侧聊。', '侧边聊天正在关闭。问题已保留，请重新打开侧边聊天后重试。'],
      ['来源会话已归档。侧聊记录会保留，请先恢复来源会话。', '来源会话已归档。问题已保留，请恢复来源会话后重试。'],
      ['侧聊正在停止、结束或已归档。记录会保留，请在恢复后再操作。', '侧边聊天暂时不能接收追问。问题已保留，请在侧边聊天恢复后重试。'],
      ['侧聊仍在旧的运行状态中。请等当前处理结束后再操作。', '追问尚未提交。问题已保留，请等当前回答结束后再提交。'],
    ])
    const lifecycleLabels = {
      stopping: '停止本轮待确认', ending: '结束归档待确认', archived: '已归档 · 只读',
      restoring: '恢复待确认',
    }
    const lifecycleNextSteps = {
      stopping: '排队追问会保留，请核对本轮状态。',
      ending: '侧边聊天记录会保留。请核对状态，或继续结束并归档。',
      restoring: '归档记录会保留，请核对恢复状态。',
    }
    const lifecycleOutcomes = new Map([
      ['已停止本轮，排队追问可继续', '已停止本轮，排队追问可继续'],
      ['已停止本轮，已排队追问按宿主规则保留', '已停止本轮，排队追问可继续'],
      ['本轮已结束', '本轮已结束'],
      ['宿主已确认该轮结束', '本轮已结束'],
    ])
    const lifecycleFailures = {
      lifecycleState: '暂时无法核对侧边聊天状态。记录会保留，请稍后核对状态。',
      stopTurn: '暂时无法确认本轮是否停止。排队追问会保留，请核对状态。',
      endSidechat: '暂时无法确认归档结果。侧边聊天记录会保留，请核对状态。',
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
        fontFamily: 'var(--dsw-font-family, sans-serif)', lineHeight: '18px', fontWeight: 400,
      },
      toolbarButton: {
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: '7px',
        padding: '4px 8px', cursor: 'pointer', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1d1d1b)', fontSize: '12px', whiteSpace: 'nowrap',
      },
      dialog: {
        width: 'min(428px, calc(100vw - 32px))', boxSizing: 'border-box', padding: '18px 20px',
        fontFamily: 'var(--dsw-font-family, sans-serif)', fontSize: '13px', lineHeight: '20px',
        maxHeight: 'calc(100dvh - 32px)', overflowWrap: 'anywhere',
        border: '1px solid var(--dsw-alias-border-l3, #888)', borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)', color: 'var(--dsw-alias-label-primary, CanvasText)',
      },
      dialogTitle: { fontSize: '15px', fontWeight: 600, lineHeight: '22px', margin: '0 0 14px' },
      dialogActions: {
        display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
        flexWrap: 'wrap', gap: '8px', marginTop: '12px',
      },
      conversation: {
        position: 'relative', flex: 1, width: '100%', minWidth: 0, minHeight: 0,
        overflow: 'hidden',
      },
      draft: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10, height: '100%', boxSizing: 'border-box' },
      textarea: {
        width: '100%', minHeight: 120, resize: 'vertical', boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2, #d8d4ca)', borderRadius: 8,
        padding: 10, font: 'inherit', color: 'var(--dsw-alias-label-primary, #1d1d1b)',
        background: 'var(--dsw-alias-bg-elevated, #fff)',
      },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      closeNotice: {
        width: 'fit-content', alignSelf: 'center', boxSizing: 'border-box', maxWidth: 'min(42rem, calc(100% - 24px))',
        margin: '4px auto', overflowWrap: 'anywhere', fontFamily: 'var(--dsw-font-family, sans-serif)', lineHeight: '20px',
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
      draftFooter: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
      },
    }

    const composerCss = `
      .dsh-sc-record {
        display: flex; align-items: center; gap: 12px; min-width: 0; width: 100%;
        box-sizing: border-box; padding: 10px 12px; min-height: 42px;
        background: transparent; border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 10px; text-align: start; cursor: pointer;
        font: 400 13px/20px var(--dsw-font-family, sans-serif);
        color: var(--dsw-alias-label-primary);
      }
      .dsh-sc-record:enabled:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .dsh-sc-record:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
      .dsh-sc-record:disabled { cursor: default; opacity: .65; }
      .dsh-sc-record-title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .dsh-sc-record-action {
        flex: none; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px;
      }
      .dsh-sc-record:enabled:is(:hover, :focus-visible) .dsh-sc-record-action { color: inherit; }
      .dsh-sc-selection {
        display: inline-flex; align-items: stretch; max-width: 100%; box-sizing: border-box;
        color: var(--dsw-alias-label-primary, CanvasText); background: var(--dsw-alias-bg-layer-1, Canvas);
        border: 1px solid var(--dsw-alias-border-l3, ButtonBorder); border-radius: 10px;
        overflow: hidden; box-shadow: 0 2px 9px rgb(0 0 0 / 14%);
      }
      .dsh-sc-selection > button {
        appearance: none; border: 0; border-radius: 0; margin: 0; padding: 4px 8px;
        font: 500 13px/20px var(--dsw-font-family, sans-serif); color: inherit;
        background: transparent; white-space: nowrap; cursor: pointer;
      }
      .dsh-sc-selection > button + button { border-inline-start: 1px solid var(--dsw-alias-border-l3, ButtonBorder); }
      .dsh-sc-selection > button:is(:hover, :focus-visible):enabled { background: color-mix(in srgb, currentColor 11%, transparent); }
      .dsh-sc-selection > button:active:enabled { background: color-mix(in srgb, currentColor 18%, transparent); }
      .dsh-sc-selection > button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, Highlight); outline-offset: -2px; }
      .dsh-sc-selection > button:disabled { opacity: .5; cursor: default; }
      .dsh-sc-modal p { margin: 8px 0; }
      .dsh-sc-modal button { font-family: inherit; line-height: 18px; min-inline-size: 62px; }
      .dsh-sc-modal button:focus-visible, .dsh-sc-meta summary:focus-visible {
        outline: 2px solid var(--dsw-focus-ring-color, Highlight); outline-offset: 2px;
      }
      .dsh-sc-modal [role=status]:empty { display: none; }
      .dsh-sc-modal dl { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 8px 16px; margin: 0; }
      .dsh-sc-modal dt, .dsh-sc-hint { color: var(--dsw-alias-label-secondary, GrayText); }
      .dsh-sc-modal dd { margin: 0; font-weight: 500; }
      .dsh-sc-meta { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline;
        font-family: var(--dsw-font-family, sans-serif); line-height: 20px; }
      .dsh-sc-meta summary { cursor: pointer; width: fit-content; }
      .dsh-sc-meta details[open] { flex-basis: 100%; }
      .dsh-sc-meta strong { color: var(--dsw-alias-label-primary); font-weight: 600; }
      .dsh-sc-inbox { flex: 0 1 auto; min-height: 0; min-width: 0; max-block-size: min(30dvh, 17rem); overflow-y: auto; overflow-wrap: anywhere; }
      .dsh-sc-transfer, .dsh-sc-receipts { min-width: 0; padding: 4px 8px; font: inherit; font-size: 12px; }
      .dsh-sc-receipts summary { cursor: pointer; }
      .dsh-sc-receipts pre { white-space: pre-wrap; font: inherit; margin: 4px 0; }
      .dsh-sc-delivery-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; max-height: calc(100dvh - 24px); }
      .dsh-sc-transfer-review { display: grid; gap: 6px; }
      .dsh-sc-transfer-review select, .dsh-sc-transfer-review textarea { font: inherit; color: inherit; background: var(--dsw-alias-bg-l1, Canvas); max-width: 100%; }
      .dsh-sc-transfer-review pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; margin: 0; }
      .dsh-sc-transfer-actions { display: flex; flex-wrap: wrap; gap: 6px; }
      .dsh-sidechat-composer, .dsh-sc-status-wrap {
        --dsh-sc-composer-margin: 12px;
        --dsh-sc-composer-padding: 8px;
      }
      .dsh-sc-status-wrap { color: var(--dsw-alias-label-tertiary); text-align: center; padding: 4px 0; font-size: 12px; line-height: 22px; }
      .dsh-sc-menu-label { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }
      .dsh-sc-menu-label small { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
      .dsh-sc-menu-label small:last-child { margin-left: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dsh-sc-tools-menu { container-type: inline-size; }
      @container (max-width: 325px) { .dsh-sc-menu-label small:first-child { display: none; } }
      .dsh-sc-access { display: flex; align-items: center; gap: 6px; border-radius: 999px; height: 28px; padding: 0 8px;
        border: 0; background: transparent; font: inherit; font-size: 13px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
      .dsh-sc-access:hover, .dsh-sc-access[aria-expanded=true] { background: var(--dsw-alias-interactive-bg-hover); }
      .dsh-sc-access:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, Highlight); }
      .dsh-sidechat-history-view {
        &[data-sc-writable=false] [data-conversation-region=composer] { display: none; }
        & [data-composer-card] > :not(:has([data-slot="conversation.input.left"])) { display: none; }
        & [data-composer-card]:has(.dsh-sidechat-composer-input:focus-visible) {
          outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, Highlight);
          outline-offset: 2px;
        }
        & [data-composer-card] > :has([data-slot="conversation.input.left"]) {
          display: flex; flex-wrap: wrap; align-items: center; gap: 12px 8px; container: sc-controls / inline-size;
          & > :has([data-slot="conversation.input.left"]), & .dsh-sidechat-composer, & .dsh-sidechat-composer-footer { display: contents; }
          & > :has([data-slot="conversation.input.left"]) > :not([data-slot="conversation.input.left"]),
          & > :has([data-slot="conversation.input.model"]) > :not(:has([data-slot="conversation.input.model"])),
          & [data-slot="conversation.input.right"] { display: none; }
          & .dsh-sidechat-composer > :not(.dsh-sidechat-composer-footer) { flex: 1 0 100%; min-width: 0; }
          & .dsh-sidechat-composer-submit { order: 3; }
          & .dsh-sidechat-composer-status { order: 1; }
          & .dsh-sidechat-composer-footer { container-type: normal; }
          & > :has([data-slot="conversation.input.model"]) { order: 2; }
          & .dsh-sidechat-editor { flex-basis: 100%; transform: translateY(-4px); }
          & .dsh-sidechat-composer-status:not(:empty) { flex-basis: 100%; order: -1; max-block-size: 4.5em; overflow-y: auto; }
          @container sc-controls (max-width: 400px) {
            & > :has([data-slot="conversation.input.model"]) { --dsh-composer-model-text-display: none; --dsh-composer-model-icon-display: block; }
          }
          @container sc-controls (max-width: 520px) { & .dsh-sc-access span { display: none; } }
        }
      }

      .dsh-sidechat-composer {
        box-sizing: border-box;
        display: flex;
        flex: none;
        flex-direction: column;
        min-width: 0;
        margin: 10px var(--dsh-sc-composer-margin) 0;
        padding: 8px var(--dsh-sc-composer-padding);
        gap: 8px;
        border: 0;
        --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
        border-radius: var(--dsw-radius-panel, 12px);
        background: var(--dsw-specific-input-major, Canvas);
        box-shadow: var(--dsw-elevation-soft);
        font-size: var(--dsh-content-font-size, 14px);
        line-height: calc(24px + var(--dsh-content-font-delta, 0px));
      }
      .dsh-sidechat-composer:focus-within {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, Highlight);
        outline-offset: 2px;
      }
      .dsh-sc-quotes {
        display: flex; flex-wrap: wrap; align-items: flex-start; gap: 5px;
        min-width: 0; max-height: min(10rem, 22dvh); overflow-y: auto;
        padding: 2px 4px; box-sizing: border-box;
      }
      [data-composer-input=true] [data-composer-quote] [data-quote-preview][data-removable] {
        display: inline-flex; vertical-align: middle; margin-inline: 2px; max-width: min(96%, 300px);
        &::before {
          content: ""; flex: none; width: 14px; height: 14px; background: currentColor;
          mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M2 11V8c0-2.7 1.4-4.5 4.3-5l.4 1.5C5 5 4.2 6 4.2 7.4H7V12H2ZM9 11V8c0-2.7 1.4-4.5 4.3-5l.4 1.5C12 5 11.2 6 11.2 7.4H14V12H9Z'/%3E%3C/svg%3E") center/contain no-repeat;
        }
        & [data-quote-preview-text] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        & > button { order: 1; width: 24px; height: 24px; margin: 0; }
        & > button svg:first-child { display: none; }
        & > button svg:last-child { opacity: 1; }
        & > button:hover { background: var(--dsw-alias-interactive-bg-hover); }
        & > button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, Highlight); }
      }
      [data-composer-input=true] [data-composer-quote] [data-quote-preview][data-removable],
      .dsh-sc-quote {
        align-items: center; gap: 4px; min-width: 0;
        padding: 2px 3px 2px 8px; box-sizing: border-box; border-radius: 9px;
        color: var(--dsw-alias-label-secondary, CanvasText);
        background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-specific-selector));
        font: 400 13px/20px var(--dsw-font-family, sans-serif);
      }
      .dsh-sc-quote { display: flex; max-width: 100%; }
      .dsh-sc-quote > svg { flex: none; }
      .dsh-sc-quote button {
        display: flex; align-items: center; gap: 4px; min-width: 0; padding: 0;
        font: inherit; color: inherit; border: 0; background: transparent; border-radius: 6px;
        cursor: pointer;
      }
      .dsh-sc-quote button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, Highlight); }
      .dsh-sc-quote button:hover:enabled { color: var(--dsw-alias-label-primary, CanvasText); }
      .dsh-sc-quote button:disabled { opacity: .5; cursor: default; }
      .dsh-sc-quote-preview, .dsh-sc-quote-preview span {
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
      }
      .dsh-sc-quote-preview svg { flex: none; }
      .dsh-sc-quote-preview[aria-expanded=true] svg { transform: rotate(180deg); }
      .dsh-sc-quote .dsh-sc-unquote { flex: none; width: 24px; height: 24px; justify-content: center; border-radius: 50%; }
      .dsh-sc-quote .dsh-sc-unquote:hover:enabled { background: var(--dsw-alias-interactive-bg-hover); }
      .dsh-sc-quote:has(.dsh-sc-quote-full) { flex-wrap: wrap; flex-basis: 100%; }
      .dsh-sc-quote:has(.dsh-sc-quote-full) .dsh-sc-quote-preview { flex: 1; justify-content: space-between; }
      .dsh-sc-quote-full {
        flex: 1 0 100%; box-sizing: border-box; min-width: 0; padding: 0 6px 4px 0;
        white-space: pre-wrap; overflow-wrap: anywhere; max-height: min(6rem, 12dvh); overflow-y: auto;
      }
      .dsh-sidechat-editor {
        position: relative;
        min-width: 0;
        border-radius: inherit;
      }
      .dsh-sidechat-focused-placeholder { display: none; }
      /* Chromium clips focused textarea placeholders even with text-overflow: ellipsis. */
      .dsh-sidechat-composer-input:focus::placeholder { -webkit-text-fill-color: transparent; }
      .dsh-sidechat-composer-input:focus:placeholder-shown + .dsh-sidechat-focused-placeholder {
        display: block;
        position: absolute;
        inset: 4px 4px auto 6px;
        color: var(--dsw-alias-label-caption);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
      }
      .dsh-sidechat-composer-input {
        box-sizing: border-box;
        display: block;
        width: 100%;
        min-width: 0;
        field-sizing: content;
        min-block-size: calc(36px + var(--dsh-content-font-delta, 0px));
        max-block-size: min(12em, 30dvh);
        margin: 0;
        padding: 4px 4px 4px 6px;
        border: 0;
        border-radius: inherit;
        outline: 0;
        resize: none;
        overflow-y: auto;
        color: var(--dsw-alias-label-primary, CanvasText);
        background: transparent;
        font: inherit;
      }
      .dsh-sidechat-composer-input:placeholder-shown {
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .dsh-sidechat-composer-input::placeholder {
        opacity: 1;
        color: var(--dsw-alias-label-caption);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dsh-sidechat-tab-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 14px;
        width: 14px;
        height: 14px;
      }
      .dsh-sidechat-tab-activity {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--dsw-alias-label-secondary);
        animation: dsh-sidechat-pulse 1s ease-in-out infinite alternate;
      }
      @keyframes dsh-sidechat-pulse { from { opacity: .4; } to { opacity: 1; } }
      @media (prefers-reduced-motion: reduce) {
        .dsh-sidechat-tab-activity { animation: none; opacity: .85; }
      }
      .dsh-sidechat-composer-footer {
        container-type: inline-size;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .dsh-sidechat-composer-status {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
        color: var(--dsw-alias-label-secondary, CanvasText);
        font-size: 12px;
        line-height: 18px;
      }
      .dsh-sidechat-composer-tools {
        display: grid;
        place-items: center;
        flex: none;
        width: 32px;
        height: 32px;
        corner-shape: round;
        padding: 0;
        border: 0;
        border-radius: 50%;
        color: var(--dsw-alias-label-primary, CanvasText);
        background: var(--dsw-specific-selector, transparent);
        cursor: pointer;
      }
      .dsh-sidechat-composer-tools:hover:not(:disabled) {
        background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-specific-selector));
      }
      .dsh-sidechat-composer-tools:disabled {
        opacity: .5;
        cursor: default;
      }
      .dsh-sidechat-composer-submit {
        flex: none;
        display: grid; place-items: center; width: 32px; height: 32px; padding: 0; corner-shape: round;
        border: 0;
        border-radius: 999px;
        color: var(--dsw-alias-label-on-color, white);
        background: var(--dsw-alias-button-info-fill, Highlight);
        font: inherit;
        font-size: 12px;
        font-weight: 600;
        white-space: nowrap;
        cursor: pointer;
      }
      .dsh-sidechat-composer-submit:hover:not(:disabled) {
        background: var(--dsw-alias-button-info-hover, Highlight);
      }
      .dsh-sidechat-composer-submit:disabled {
        opacity: .4;
        cursor: default;
      }
      .dsh-sidechat-composer-tools:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, Highlight);
        outline-offset: 2px;
      }
      .dsh-sidechat-tools-notes {
        max-width: min(224px, calc(100vw - 32px));
        padding: 4px 8px;
        color: var(--dsw-alias-label-secondary, CanvasText);
        font-size: 12px;
        line-height: 18px;
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .dsh-sidechat-file-list {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        max-block-size: min(6rem, 16dvh);
        overflow-y: auto;
      }
      .dsh-sidechat-file-reference {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        max-width: 100%;
        padding: 2px 5px 2px 8px;
        border: 1px solid var(--dsw-alias-border-l2, GrayText);
        border-radius: var(--dsw-radius-md, 8px);
        background: var(--dsw-alias-interactive-bg-hover, Canvas);
        font-size: 12px;
        line-height: 18px;
      }
      .dsh-sidechat-file-reference > span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dsh-sidechat-file-reference button {
        padding: 0 4px;
        color: inherit;
        background: transparent;
        border: 0;
        border-radius: 4px;
        font: inherit;
        cursor: pointer;
      }
      .dsh-sidechat-file-reference button:hover:not(:disabled) {
        background: var(--dsw-alias-interactive-bg-hover-solid, Canvas);
      }
      .dsh-sidechat-history-button.dsh-sidechat-history-button {
        flex: none;
        min-width: 26px;
        min-height: 26px;
        padding-inline: 9px;
        border: 1px solid var(--dsw-alias-border-l2, GrayText);
        border-radius: 999px;
        background: transparent;
        color: var(--dsw-alias-label-secondary, CanvasText);
        font-size: 13px;
        font-weight: 500;
        line-height: 20px;
        white-space: nowrap;
      }
      .dsh-sidechat-history-button.dsh-sidechat-history-button:hover {
        background: var(--dsw-alias-interactive-bg-hover, Canvas);
        color: var(--dsw-alias-label-primary, CanvasText);
      }
      .dsh-sidechat-history-icon { display: none; }
      @container (max-width: 240px) {
        .dsh-sidechat-history-button.dsh-sidechat-history-button { padding-inline: 5px; }
        .dsh-sidechat-history-icon { display: inline-flex; }
        .dsh-sidechat-history-label { display: none; }
      }
    `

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
      return error instanceof SidechatNotice ? error.message.replaceAll('侧聊', '侧边聊天') : fallback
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
        if (typeof record?.lifecycle !== 'string') throw new Error('宿主未返回侧边聊天状态。')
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

    const draftTitlePrefix = '侧边聊天 '

    function draftInTab(tab) {
      if (tab.kind !== 'sidechat') return
      const parsed = parseAddress(tab.contentId)
      if (parsed?.kind !== 'draft') return
      const draft = drafts.get(parsed.sidechatId)
      if (draft?.sourceSessionId === tab.sessionId) return draft
    }

    function draftNumber(title) {
      const number = Number(/^(?:侧边聊天|侧聊) ([1-9]\d*)$/.exec(title)?.[1])
      return Number.isSafeInteger(number) ? number : undefined
    }

    function firstAvailableNumber(used) {
      let number = 1
      while (used.has(number)) number += 1
      return number
    }

    function nextDraftTitle(sourceSessionId, replaceTab) {
      const used = new Set()
      for (const tab of currentCtx.sidebarRight.openTabs.getSnapshot()) {
        if (tab.sessionId !== sourceSessionId || tab.tabId === replaceTab) continue
        const number = draftNumber(draftInTab(tab)?.title)
        if (number !== undefined) used.add(number)
      }
      return draftTitlePrefix + firstAvailableNumber(used)
    }

    function restoreOpenDraftTitles() {
      const bySource = new Map()
      for (const tab of currentCtx.sidebarRight.openTabs.getSnapshot()) {
        const draft = draftInTab(tab)
        if (draft === undefined) continue
        if (!bySource.has(tab.sessionId)) bySource.set(tab.sessionId, new Set())
        bySource.get(tab.sessionId).add(draft)
      }
      let changed = false
      for (const opened of bySource.values()) {
        const used = new Set()
        const missingNumbers = []
        for (const draft of opened) {
          const number = draftNumber(draft.title)
          if (number === undefined || used.has(number)) {
            missingNumbers.push(draft)
            continue
          }
          used.add(number)
          const title = draftTitlePrefix + number
          if (draft.title !== title) {
            draft.title = title
            changed = true
          }
        }
        for (const draft of missingNumbers) {
          const number = firstAvailableNumber(used)
          used.add(number)
          draft.title = draftTitlePrefix + number
          changed = true
        }
      }
      if (changed) persistDrafts()
    }

    function openDraft(sourceSessionId, quote, options, carried) {
      const sidechatId = uuid()
      const title = nextDraftTitle(sourceSessionId, options?.replaceTab)
      const draft = {
        kind: 'draft', sidechatId, sourceSessionId, quote: quote ?? '', quoteParts: carried?.quoteParts,
        title, question: carried?.question ?? '',
        fileReferences: carried?.fileReferences ?? [], attachments: carried?.attachments ?? [],
      }
      drafts.set(sidechatId, draft)
      persistDrafts()
      void captureContext(draft).catch(() => {})
      openSourceResource(sourceSessionId, draftAddress(sidechatId), options)
      return sidechatId
    }

    function rememberChild({ childId, parentSessionId, sidechatId, title, activationMessageId, messageId }) {
      const id = activationMessageId ?? messageId
      if (typeof id === 'string' && id) firstReceipts.set(id, parentSessionId)
      childParents.set(childId, { sidechatId, parentSessionId })
      if (typeof title === 'string' && title.trim() !== '') {
        childTitles.set(childId, displayTitle(title, '侧边聊天'))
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

    const joinedDraft = '已加入主会话草稿'
    const existingDraft = '主会话草稿已有该引用'
    const stagedDraft = '已暂存，尚未写入。请在本窗口退出前取回。'
    const transientNotices = new Map()
    function draftNotice(actorId, message, sourceId, quotes) {
      transientNotices.get(actorId)?.dispose()
      if (message === joinedDraft || message === existingDraft) {
        // A newer result replaces the previous success for this source, never a recovery action.
        for (const [other, entry] of transientNotices) {
          if (entry.sourceId === sourceId) draftNotice(other, null)
        }
        const clear = () => draftNotice(actorId, null)
        const timer = setTimeout(clear, 2600)
        let unsubscribe
        transientNotices.set(actorId, { sourceId, dispose() {
          transientNotices.delete(actorId)
          clearTimeout(timer)
          unsubscribe?.()
        } })
        const input = getDraftInput(sourceId)
        unsubscribe = input?.state?.subscribe(() => {
          if (!quotes.every(text => input.draftSnapshot?.quotes?.some(q => q.text === text))) clear()
        })
      }
      if (message) draftNotices.set(actorId, message)
      else draftNotices.delete(actorId)
      for (const listener of pendingListeners) listener()
    }

    function insertPendingDraftQuotes(sessionId, actorId = sessionId) {
      const pending = pendingDrafts.get(sessionId)
      if (pending === undefined) return
      let count = 0
      let inserted = false
      let input
      try {
        input = getDraftInput(sessionId)
        for (const text of pending) {
          const normalized = text.replace(/\r\n?/g, '\n')
          const hasQuote = input?.draftSnapshot?.quotes?.some(quote => quote.text === normalized)
          if (!hasQuote) {
            if (input?.insertQuote(text) !== true) break
            inserted = true
          }
          count += 1
        }
      } catch {}
      if (count === pending.length) pendingDrafts.delete(sessionId)
      else if (count > 0) pendingDrafts.set(sessionId, pending.slice(count))
      persistPending()
      draftNotice(actorId, count < pending.length ? stagedDraft : inserted ? joinedDraft : existingDraft, sessionId, pending)
    }

    function insertDraft(sessionId, text, actorId = sessionId) {
      queueDraftQuote(sessionId, text)
      insertPendingDraftQuotes(sessionId, actorId)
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

    function openDeliveryDialog(initial, trigger) {
      deliveryDialog?.close()
      const dialog = document.createElement('dialog')
      dialog.setAttribute('aria-labelledby', 'dsh-sidechat-delivery-title')
      Object.assign(dialog.style, styles.dialog)
      let attempt = initial
      let closed = false
      let feedback = ''
      const hints = {
        'not-sent': '未发出。请回到来源主会话自行发送。',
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
      dialog.className = 'dsh-sc-modal dsh-sc-delivery-dialog'
      const title = element('h2', '历史回传状态', styles.dialogTitle)
      title.id = 'dsh-sidechat-delivery-title'
      const target = element('strong', initial.targetTitle ?? '来源主会话', { overflowWrap: 'anywhere' })
      target.title = initial.targetSessionId
      const content = element('div', undefined, { minHeight: '0', overflowY: 'auto' })
      content.tabIndex = 0
      const state = element('p')
      state.setAttribute('role', 'status')
      const label = element('div', '发送内容')
      const body = element('pre', undefined, { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        padding: '8px', margin: '4px 0', font: 'inherit', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: '8px' })
      const note = element('p')
      content.append(element('div', '目标会话'), target, state, label, body, note)
      const actions = element('div', undefined, styles.dialogActions)
      const closeButton = button('取消', () => dialog.close())
      closeButton.autofocus = true
      const action = button('核对状态', () => void update())
      actions.append(closeButton, action)
      dialog.append(title, content, actions)
      const render = () => {
        if (closed) return
        const busy = sendingDeliveries.has(attempt.sidechatId)
        closeButton.textContent = '关闭'
        const canCheck = ['queued', 'unknown'].includes(attempt.status)
        if (document.activeElement === action && (busy || !canCheck)) closeButton.focus()
        action.hidden = !canCheck
        action.disabled = busy
        const message = busy ? '正在处理…' : deliveryLabels[attempt.status]
        state.hidden = !message
        state.textContent = message ?? ''
        body.hidden = label.hidden = !attempt.text
        const fullText = attempt.text ? '【侧边聊天回传】\n' + attempt.text : ''
        if (body.textContent !== fullText) body.textContent = fullText
        const detail = busy ? '' : (feedback || hints[attempt.status])
        note.hidden = !detail
        note.textContent = detail ?? ''
      }
      const update = async () => {
        if (sendingDeliveries.has(attempt.sidechatId) || !['queued', 'unknown'].includes(attempt.status)) return
        sendingDeliveries.add(attempt.sidechatId)
        feedback = ''
        render()
        try {
          const { messageId, sidechatId, targetSessionId } = attempt
          const result = await rpc('deliveryStatus', { messageId, sidechatId })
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
      const keepFocus = () => {
        if (dialog.open && deliveryDialog === dialog && !dialog.contains(document.activeElement)) {
          closeButton.focus({ preventScroll: true })
        }
      }
      const afterLayout = () => window.requestAnimationFrame(keepFocus)
      document.addEventListener('focusin', keepFocus)
      window.addEventListener('resize', afterLayout)
      window.addEventListener('focus', afterLayout)
      dialog.addEventListener('close', () => {
        closed = true
        unsubscribe()
        unsubscribeLifecycle()
        document.removeEventListener('focusin', keepFocus)
        window.removeEventListener('resize', afterLayout)
        window.removeEventListener('focus', afterLayout)
        dialog.remove()
        if (deliveryDialog === dialog) {
          deliveryDialog = undefined
          window.requestAnimationFrame(() => {
            if (deliveryDialog || document.querySelector('dialog[open]')) return
            const child = document.querySelector('[data-sidechat-child="' + CSS.escape(initial.childId) + '"]')
            const source = document.querySelector('[data-conversation-session="' + CSS.escape(initial.targetSessionId) + '"]')
            const fallback = [trigger, child?.querySelector('[data-sidechat-input="followup"] textarea'),
              child?.querySelector('button:not(:disabled)'), source?.querySelector('[data-composer-input=true]')]
            fallback.find(node => node?.isConnected && node.getClientRects().length && !node.closest('[hidden],[inert]'))?.focus({ preventScroll: true })
          })
        }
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
      return { id: 'delivery', label: `回传 · ${status}`, onClick: trigger => openDeliveryDialog(attempt, trigger) }
    }

    function DraftNotice({ sessionId, actorId = sessionId }) {
      const count = React.useSyncExternalStore(subscribeToPending, () => pendingDrafts.get(sessionId)?.length ?? 0)
      const message = React.useSyncExternalStore(subscribeToPending, () => draftNotices.get(actorId))
      const source = sessionId === actorId
      const pending = count > 0 && (source || message === stagedDraft)
      const status = pending ? stagedDraft : message === stagedDraft ? '' : message
      if (!status) return null
      const recover = async () => {
        if (!source) {
          try { await currentCtx.uiWorkspace.openSession(sessionId) }
          catch { draftNotice(actorId, stagedDraft); return }
        }
        insertPendingDraftQuotes(sessionId, actorId)
      }
      return h('div', { className: 'dsh-sc-draft-notice', 'aria-label': '主会话草稿', style: { ...styles.closeNotice, flexWrap: 'wrap' } },
        h('span', { role: 'status' }, status),
        pending && h('button', { type: 'button', style: styles.toolbarButton, onClick: recover },
          source ? `取回到主会话草稿（${count}）` : '返回来源并取回'),
        !pending && h('button', { type: 'button', 'aria-label': '关闭草稿提示', style: styles.composerEntry,
          onClick: () => draftNotice(actorId, null) }, '×'))
    }

    function menuButton(label, onClick, disabled = false) {
      return h('button', {
        type: 'button', role: 'menuitem', disabled,
        onPointerDown: event => event.preventDefault(),
        onClick,
      }, label)
    }

    function QuoteCard({ text, onRemove }) {
      const [expanded, setExpanded] = useState(false)
      const [clipped, setClipped] = useState(false)
      const preview = React.useRef(null)
      const multiline = /[\r\n]/.test(text)
      React.useLayoutEffect(() => {
        // Measuring the shorter collapse label would replace the focused button on Escape.
        if (expanded) return
        const node = preview.current
        const measure = () => {
          const label = node.firstElementChild ?? node
          setClipped(label.scrollWidth > label.clientWidth)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        measure()
        return () => observer.disconnect()
      }, [text, clipped, expanded])
      const expandable = multiline || clipped || expanded
      const summary = text.replace(/\s+/g, ' ').trim()
      return h('div', { className: 'dsh-sc-quote', role: 'group', 'aria-label': '引用',
        onKeyDown: event => {
          if (expanded && event.key === 'Escape') {
            event.stopPropagation()
            preview.current.focus()
            setExpanded(false)
          }
        } },
        h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true },
          h('path', { d: 'M2 11V8c0-2.7 1.4-4.5 4.3-5l.4 1.5C5 5 4.2 6 4.2 7.4H7V12H2ZM9 11V8c0-2.7 1.4-4.5 4.3-5l.4 1.5C12 5 11.2 6 11.2 7.4H14V12H9Z' })),
        expandable ? h('button', {
          ref: preview, type: 'button', className: 'dsh-sc-quote-preview',
          'aria-label': expanded ? '收起引用' : '展开引用', 'aria-expanded': expanded,
          onClick: () => setExpanded(value => !value),
        }, h('span', null, expanded ? '收起引用' : summary),
        h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true },
          h('path', { d: 'M2 4l4 4 4-4', stroke: 'currentColor', fill: 'none' })))
          : h('span', { ref: preview, className: 'dsh-sc-quote-preview' }, summary),
        h('button', {
          type: 'button', className: 'dsh-sc-unquote', disabled: onRemove === undefined,
          'aria-label': '移除引用', title: '移除引用', onClick: onRemove,
        }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': true },
          h('path', { d: 'M4 4l6 6m0-6-6 6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))),
        expanded && h('div', { className: 'dsh-sc-quote-full', tabIndex: 0 }, text),
      )
    }

    const quoteTargets = new Set()
    function visibleQuoteTarget(parentId) {
      const matches = [...quoteTargets].filter(t => t.parentId === parentId &&
        t.node?.isConnected && t.node.checkVisibility({ visibilityProperty: true }) &&
        !t.node.closest('[inert],[aria-hidden="true"]'))
      return matches.length === 1 ? matches[0] : undefined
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
        return h('div', { className: 'dsh-sc-selection', role: 'menu', 'aria-label': '侧边聊天操作' },
          menuButton('添加到对话', () => {
            const input = followupInputs.get(props.sessionId)
            if (!sidechatWritable(child.sidechatId) || !input?.canQuote()) return
            props.clearSelection(); props.dismiss()
            input.addQuote(text)
          }, followupInputs.get(props.sessionId)?.canQuote() !== true),
          menuButton('加入主会话草稿', () => {
            props.clearSelection(); props.dismiss()
            if (!sidechatWritable(child.sidechatId)) return
            insertDraft(child.parentSessionId, text, props.sessionId)
          }),
        )
      }
      const destination = visibleQuoteTarget(props.sessionId)
      return h('div', { className: 'dsh-sc-selection', role: 'menu', 'aria-label': '侧边聊天操作' },
        menuButton('添加到对话', quote),
        menuButton('在侧边聊天中提问', () => {
          if (destination !== visibleQuoteTarget(props.sessionId) || (destination && !destination.canQuote())) return
          props.clearSelection(); props.dismiss()
          if (destination) destination.addQuote(text)
          else openDraft(props.sessionId, text)
        }, !!destination && !destination.canQuote()),
      )
    }

    function OpenButton(props) {
      const embedded = React.useContext(EmbeddedInput)
      const session = props.useSession(value => value)
      const [error, setError] = useState('')
      if (embedded || !hasSource(props.sessionId, session)) return null
      const openFromCurrent = async () => {
        setError('')
        try {
          openDraft(await resolveSource(props.sessionId))
        } catch (error) {
          setError(notice(error, '暂时无法新建侧边聊天，请在来源会话中重试。'))
        }
      }
      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          style: styles.composerEntry,
          onClick: () => void openFromCurrent(),
        }, newSidechatLabel),
        error === '' ? null : h('span', { role: 'status', style: styles.error }, error),
      )
    }

    function referencePaths(value) {
      return Array.isArray(value) ? value.filter(path => typeof path === 'string'
        && /^(?:[a-z]:[\\/]|\\\\)/i.test(path) && !/["\u0000-\u001f\u007f-\u009f]/u.test(path)) : []
    }

    function appendFileReferences(question, paths) {
      if (paths.length === 0) return question
      const mentions = paths.map(path => /\s/u.test(path) ? '@"' + path + '"' : '@' + path)
      return question + '\n\n' + mentions.join(' ')
    }

    // Only metadata survives serialization. File objects stay in this window until submission/removal.
    const followupFiles = new Map()
    const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
    async function encodeUploads(items = []) {
      const result = []
      for (const { name, mediaType, file } of items) {
        if (!file) throw new Error('Missing attachment')
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = reader.onabort = reject
          reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
          reader.readAsDataURL(file)
        })
        result.push({ name, mediaType, data })
      }
      return result
    }

    function ImagePreview({ file }) {
      const [url, setUrl] = useState()
      React.useEffect(() => {
        const src = URL.createObjectURL(file)
        setUrl(src)
        return () => URL.revokeObjectURL(src)
      }, [file])
      return h('img', { src: url, alt: '', width: 28, height: 28, style: { objectFit: 'cover', borderRadius: 4 } })
    }

    function draftHasContent(draft) {
      return Boolean(draft.question?.trim() || draft.quote || draft.attachments?.length || referencePaths(draft.fileReferences).length)
    }

    function ComposerTools({ disabled, onAdd, onAttach, onNotice, target }) {
      const upload = React.useRef(null)
      const [open, setOpen] = useState(false)
      const picker = React.useRef(null)
      const pathsOnly = React.useRef(false)
      const pick = only => {
        pathsOnly.current = only
        setOpen(false)
        picker.current?.click()
      }
      const trigger = React.useRef(null)
      const label = '添加文件或调用指令'
      const pathFor = window.__DSH_HOST_PATHS__?.pathFor
      const pending = React.useRef(false)
      const card = React.useRef(null)
      const writable = () => target && trigger.current?.getClientRects().length &&
        sidechatWritable(target.sidechatId) && childParents.get(target.childId)?.sidechatId === target.sidechatId
      const command = async action => {
        setOpen(false)
        if (!writable() || pending.current) return
        const sessionId = target.childId
        const sessions = currentCtx.sessions
        if (sessions.binding(sessionId)?.session.getSnapshot().openState !== 'open') {
          onNotice('侧边聊天尚未连接，请重新打开后再试。')
          return
        }
        onNotice('')
        pending.current = true
        try {
          if (action === 'model') {
            requestAnimationFrame(() => {
              if (!writable()) return
              const button = trigger.current.closest('[data-composer-card]')?.querySelector('[data-slot="conversation.input.model"] button:enabled')
              if (button) { button.focus(); button.click() }
              else onNotice('当前侧边聊天无法选择模型。')
            })
          } else if (action === 'export') {
            const menu = currentCtx.contextMenus.resolve({ kind: 'sessionHeader', value: { sessionId } })
            try {
              await menu.ready
              if (!writable()) return
              const item = menu.source.getSnapshot().find(item => item.id === 'session-log-download.export/download')
              if (!item || item.disabled) onNotice('当前侧边聊天暂时无法下载日志。')
              else menu.select(item.id)
            } finally { menu.dispose() }
          }
        } catch { onNotice('无法确认操作结果，请检查当前侧边聊天。') }
        finally { pending.current = false }
      }
      const item = (label, code, detail) => h('span', { className: 'dsh-sc-menu-label' },
        label, h('small', null, code), h('small', null, detail))

      return h(React.Fragment, null,
        h(Menu, {
          open: open && !disabled, onClose: () => setOpen(false),
          anchorRef: card, minWidthFromAnchor: true, listClassName: 'dsh-sc-tools-menu',
          portal: true, side: 'top', autoFocus: true,
          returnFocus: () => trigger.current,
          anchor: h(Tooltip, { label, side: 'top', delayMs: 400, portal: true, disabled: open },
            h('button', {
              type: 'button', ref: trigger, className: 'dsh-sidechat-composer-tools',
              'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': open && !disabled, disabled,
              onClick: event => {
                card.current = event.currentTarget.closest('[data-composer-card]') ?? event.currentTarget.closest('form')
                setOpen(value => !value)
              },
            }, h(IconPlusOutlineMedium, { size: 14 }))),
        },
        h('div', { className: 'dsh-sidechat-tools-notes' }, '添加'),
        h(MenuItemButton, { icon: h(IconPaperclipOutlineRegular, { size: 14 }),
          onSelect: () => pick(false) }, item('文件', 'file', '图片或本地文件引用')),
        h(MenuItemButton, { icon: h(IconPaperclipOutlineRegular, { size: 14 }),
          onSelect: () => { setOpen(false); upload.current?.click() } }, item('上传附件', '', '添加图片或文档原件')),
        h(MenuItemButton, { disabled: typeof pathFor !== 'function',
          onSelect: () => pick(true) }, '引用文件路径'),
        h('div', { className: 'dsh-sidechat-tools-notes' }, '指令'),
        h(MenuItemButton, { disabled: true, icon: h(IconCompactOutlineRegular, { size: 14 }),
          disabledReason: '当前宿主不支持手动压缩子会话。' }, item('压缩', 'compact', '子会话暂不支持')),
        h(MenuItemButton, { disabled: !target, icon: h(IconDataOutlineRegular, { size: 14 }),
          onSelect: () => command('model') }, item('模型', 'model', '选择模型和推理等级')),
        h(MenuItemButton, { disabled: !target, icon: h(IconDownloadOutlineRegular, { size: 14 }),
          onSelect: () => command('export') }, item('下载日志', 'export', '导出当前侧边聊天 ZIP')),
        !target && h('div', { role: 'note', className: 'dsh-sidechat-tools-notes' }, '发送首问后可选择模型和下载日志。')),
        h('input', {
          ref: upload, type: 'file', hidden: true, multiple: true, disabled, 'data-sidechat-upload': '',
          onChange: event => {
            onAttach(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          },
        }),
        h('input', {
          ref: picker, type: 'file', hidden: true, multiple: true, disabled, 'data-sidechat-file-picker': '',
          onChange: event => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
            if (disabled || files.length === 0) return
            // Match Desktop addFiles: local documents are mentions, images and pathless files are attachments.
            const paths = [], uploads = []
            for (const file of files) {
              let path
              try { path = pathFor?.(file) } catch { return onNotice('无法获取文件路径，请重新选择。') }
              if (!pathsOnly.current && (!path || file.type.startsWith('image/'))) uploads.push(file)
              else if (referencePaths([path]).length) paths.push(path)
              else return onNotice('无法引用所选文件的路径，输入的内容已保留。')
            }
            onNotice('')
            if (uploads.length && !onAttach(uploads)) return
            if (paths.length) onAdd(paths)
          },
        }),
      )
    }

    const handoffLabels = { pending: '待确认', 'not-sent': '未发出', unknown: '结果待核对', queued: '已入队', received: '已收到', cancelled: '已取消' }

    function HandoffRow({ row, refresh }) {
      const [editing, setEditing] = useState(false)
      const [preview, setPreview] = useState(false)
      const [text, setText] = useState(row.text)
      const [target, setTarget] = useState(row.targetId ?? (row.direction === 'to-source' ? row.sourceId : ''))
      const [noticeText, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const submitting = React.useRef(false)
      const review = React.useRef(null)
      React.useLayoutEffect(() => {
        if (editing) review.current?.querySelector('button')?.focus({ preventScroll: true })
      }, [editing, preview])
      const writable = ['pending', 'not-sent'].includes(row.status)
      const toSource = row.direction === 'to-source'
      const sourceSummary = currentCtx.sessions.list.getSnapshot().byId[row.sourceId]
      const title = option => toSource ? sourceSummary?.displayTitle || sourceSummary?.title || option.title : option.title
      const selected = row.choices.find(item => item.id === target)
      const action = async (method, event) => {
        if (!event.nativeEvent.isTrusted || submitting.current || !event.currentTarget.isConnected
          || event.currentTarget.closest('[hidden],[inert]')) return
        submitting.current = true
        setBusy(true)
        try {
          const result = await rpc(method, { id: row.id, actorId: row.actorId, sourceId: row.sourceId,
            revision: row.revision, targetId: target, text: text.trim() })
          setNotice(handoffLabels[result.status])
          setEditing(false)
          setPreview(false)
        } catch (error) { setNotice(notice(error, '请核对原转交记录。')) }
        finally { await refresh(); submitting.current = false; setBusy(false) }
      }
      const addDraft = () => {
        const body = row.prefix + text.trim()
        if (toSource) {
          insertDraft(row.sourceId, body, row.actorId)
          setNotice('')
          return
        }
        else {
          const input = followupInputs.get(target)
          if (!input?.canQuote()) { setNotice('请先打开目标侧边聊天的可编辑输入框。'); return }
          input.addQuote(body)
        }
        setNotice('已加入目标草稿')
      }
      const btn = (label, fn, disabled = false) => h(Button, { type: 'button', size: 'sm', disabled: busy || disabled, onClick: fn }, label)
      return h('section', { className: 'dsh-sc-transfer', 'aria-label': 'Agent 转交建议', 'data-sidechat-handoff': row.id },
        h('div', { role: 'status' }, '转交建议 · ' + handoffLabels[row.status]),
        !editing && writable && h('div', { style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, row.text),
        !editing && writable && btn('查看转交建议', () => { setEditing(true); setPreview(false); setNotice('') }),
        editing && writable && h('div', { className: 'dsh-sc-transfer-review', ref: review,
          onKeyDown: e => {
            if (e.key !== 'Escape' || busy) return
            e.preventDefault()
            e.stopPropagation()
            if (preview) setPreview(false)
            else {
              const section = e.currentTarget.closest('section')
              setEditing(false)
              window.requestAnimationFrame(() => section?.querySelector('button')?.focus())
            }
          } },
          h('strong', null, preview ? '确认转交' : '核对转交内容'),
          h('label', null, '目标会话 ', h('select', { 'aria-label': '目标会话', value: target,
            disabled: preview || busy || !!row.targetId || toSource, onChange: e => setTarget(e.target.value) },
            !toSource && h('option', { value: '' }, '请选择侧边聊天'),
            row.choices.map(item => h('option', { value: item.id, key: item.id }, title(item) + ' · ' + item.id)))),
          preview ? h('pre', { 'aria-label': '即将转交的全文' }, (toSource ? '【侧边聊天回传】\n' : '') + row.prefix + text.trim()) : h('textarea', {
            'aria-label': '转交全文', value: text, maxLength: 12000, rows: 3, onChange: e => setText(e.target.value) }),
          h('div', null, toSource ? '发送后加入来源主会话的后续队列。' : '发送后作为选定侧边聊天的追问排队。'),
          h('div', { className: 'dsh-sc-transfer-actions' },
            btn('取消转交', e => action('handoffCancel', e)),
            preview ? btn('返回编辑', () => setPreview(false)) : btn('加入目标草稿', addDraft, !selected || !text.trim()),
            preview ? btn('确认发送', e => action('handoffConfirm', e), !selected || !text.trim())
              : btn('预览发送', () => setPreview(true), !selected || !text.trim()))),
        ['queued', 'unknown'].includes(row.status) && btn('核对转交状态', e => action('handoffCheck', e)),
        noticeText && h('span', { role: 'status' }, noticeText))
    }

    function HandoffInbox({ actorId, sourceId, running, visible = true }) {
      const [rows, setRows] = useState([])
      const [failure, setFailure] = useState(false)
      const request = React.useRef(0)
      const refresh = React.useCallback(async () => {
        const n = ++request.current
        try {
          const result = await rpc('handoffList', { actorId, sourceId })
          if (n === request.current) { setRows(result); setFailure(false) }
        } catch { if (n === request.current) setFailure(true) }
      }, [actorId, sourceId])
      React.useEffect(() => {
        if (!visible) return
        void refresh()
        const timer = running ? setInterval(refresh, 2500) : null
        return () => { clearInterval(timer); request.current++ }
      }, [refresh, running, visible])
      const receipts = rows.filter(row => row.status === 'received')
      const active = rows.filter(row => !['received', 'cancelled'].includes(row.status))
      if (!failure && !active.length && !receipts.length) return null
      return h('div', { className: 'dsh-sc-inbox', role: 'region', 'aria-label': '转交建议与回执' },
        failure && h('button', { type: 'button', onClick: refresh }, '重新读取转交建议'),
        active.map(row => h(HandoffRow, { key: row.id + '/' + row.revision, row, refresh })),
        receipts.length > 0 && h('details', { className: 'dsh-sc-receipts' },
          h('summary', null, `已收到的转交（${receipts.length}）`),
          ...receipts.map(row => h('section', { key: row.id, 'data-sidechat-handoff': row.id, 'aria-label': '转交回执' },
            h('strong', null, '已收到 · ' + (row.choices.find(item => item.id === row.targetId)?.title || '目标会话')),
            h('div', null, '目标会话 ' + row.targetId), h('pre', null, row.text),
            row.messageId && h('div', null, '消息 ID ' + row.messageId)))))
    }

    function MainHandoffInbox({ sessionId, useSession }) {
      const session = useSession(value => value)
      return !sessionId || session.subagent || session.blank ? null : h(React.Fragment, null,
        h(DraftNotice, { sessionId }),
        h(HandoffInbox, { key: sessionId, actorId: sessionId, sourceId: sessionId, running: session.running }))
    }


    // Keep the host's input block. The embedded composer provides the child-scoped
    // model selector and statistics. Only the protected form submits a followup.
    const EmbeddedInput = React.createContext(null)

    function ChildAccess({ value, useProjection, visible, running }) {
      const permissions = useProjection('permissions')
      const selection = useProjection('modelSelection')
      const [facts, setFacts] = useState(null)
      const [open, setOpen] = useState(false)
      const trigger = React.useRef(null)
      React.useEffect(() => {
        let live = true
        if (visible) rpc('childFacts', { childId: value.childId, sourceSessionId: value.parentId, sidechatId: value.sidechatId })
          .then(result => { if (live) setFacts(result) }).catch(() => { if (live) setFacts(null) })
        return () => { live = false }
      }, [value, visible, running, open, permissions?.currentValue])
      const names = { 'workspace-write': '工作区内修改', 'read-only': '只读', 'danger-full-access': '完全访问权限', auto: '自动审核' }
      const preset = permissions?.currentValue
      const sandbox = names[facts?.sandbox] ?? facts?.sandbox ?? '暂无数据'
      const label = names[preset] ?? (preset === 'custom' ? '自定义' : preset) ?? sandbox
      const approval = ({ never: '不请求审批', ask: '按需询问' }[facts?.approval] ?? '暂无数据')
      const last = selection?.lastUsed
      return h(Menu, {
        open: visible && open, onClose: () => setOpen(false), portal: true, side: 'top', autoFocus: true,
        returnFocus: () => trigger.current,
        anchor: h(Tooltip, { label: '访问模式，当前：' + label, side: 'top', portal: true, disabled: open },
          h('button', { type: 'button', className: 'dsh-sc-access', ref: trigger,
            'aria-label': '访问模式，当前：' + label, 'aria-haspopup': 'menu', 'aria-expanded': open,
            onClick: () => setOpen(!open) },
            h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, 'aria-hidden': true },
              h('path', { d: 'M8 1.5 2 4v3c0 4 3.4 6.3 6 7.5C10.6 13.3 14 11 14 7V4L8 1.5ZM5 8l2 2 4-4' })),
            h('span', null, label), h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true },
              h('path', { d: 'm2 4 4 4 4-4', stroke: 'currentColor', fill: 'none' })))) },
        h('div', { className: 'dsh-sidechat-tools-notes' },
          h('strong', null, '当前侧边聊天 · ' + label),
          h('div', null, '沙箱：' + sandbox), h('div', null, '交互审批：' + approval),
          h('div', null, '宿主不支持在子会话中切换访问模式。'),
          last && h('div', null, '上次请求：' + [last.provider, last.model, last.reasoningEffort].filter(Boolean).join(' / '))))
    }

    function EmbeddedFollowup({ sessionId, useProjection }) {
      const input = React.useContext(EmbeddedInput)
      if (!input?.writable || input.identity.childId !== sessionId) return null
      const { child, identity, visible, running } = input
      return h(FollowupComposer, {
        key: child.sidechatId, child, childId: sessionId, visible, target: identity,
        permission: h(ChildAccess, { value: identity, useProjection, visible, running }),
      })
    }


    function SidechatComposer({ target, permission, kind, input, quotes, files, onFilesChange, attachments = [], onAttach, filesLocked, status, sendLabel, disabled, onSubmit }) {
      const [fileNotice, setFileNotice] = useState('')
      const attach = files => {
        if (filesLocked || files.length === 0) return
        const next = [...attachments]
        for (const file of files) {
          const { name, size, type } = file
          const ext = name.split('.').pop().toLowerCase()
          const mediaType = Object.hasOwn(imageTypes, ext) ? imageTypes[ext] :
            Object.values(imageTypes).includes(type) ? type : undefined
          if (type.startsWith('image/') && !mediaType) return setFileNotice('请选择 PNG、JPEG、WebP 或 GIF 图片。')
          if (!name.trim() || name.length > 255 || /[\\/:*?"<>|\x00-\x1f]/u.test(name)) return setFileNotice('文件名不可用，请重新选择。')
          next.push(Object.defineProperty({ id: uuid(), name, size, mediaType }, 'file', { value: file }))
        }
        if (next.length > 8 || next.reduce((n, item) => n + item.size, 0) > 12 * 1024 * 1024) {
          return setFileNotice('未添加。最多 8 个附件，共 12 MB。')
        }
        onAttach(next)
        setFileNotice('')
        input.ref.current?.focus({ preventScroll: true })
        return true
      }
      const remove = path => {
        onFilesChange(files.filter(value => value !== path))
        setFileNotice('')
        input.ref.current?.focus({ preventScroll: true })
      }
      return h('form', {
        className: 'dsh-sidechat-composer', 'data-sidechat-input': kind,
        onPasteCapture: event => {
          const files = Array.from(event.clipboardData.files)
          if (files.length) { event.preventDefault(); event.stopPropagation(); attach(files) }
        },
        onDragOverCapture: event => {
          if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation() }
        },
        onDropCapture: event => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault(); event.stopPropagation(); attach(Array.from(event.dataTransfer.files))
          }
        },
        onSubmit: event => { event.preventDefault(); void onSubmit() },
      },
      quotes && h('div', { className: 'dsh-sc-quotes' }, quotes),
      !attachments.length ? null : h('div', { className: 'dsh-sidechat-file-list', role: 'group', 'aria-label': '待发送附件' },
        attachments.map(item => h('div', {
          key: item.id, className: 'dsh-sidechat-file-reference', title: item.name + ' · ' + item.size + ' B',
          'data-sidechat-attachment': '',
        },
        item.mediaType && item.file ? h(ImagePreview, { file: item.file }) : h(IconPaperclipOutlineRegular, { size: 14 }),
        h('span', null, (item.file ? '' : '需重选 · ') + item.name),
        h('button', {
          type: 'button', 'aria-label': '移除附件：' + item.name, disabled: filesLocked,
          onClick: () => {
            onAttach(attachments.filter(other => other !== item))
            setFileNotice('')
            input.ref.current?.focus({ preventScroll: true })
          },
        }, '×')))),
      files.length === 0 ? null : h('div', { className: 'dsh-sidechat-file-list', role: 'group', 'aria-label': '文件路径引用' },
        files.map(path => {
          const name = path.split(/[\\/]/).at(-1)
          return h('div', { key: path, title: path, className: 'dsh-sidechat-file-reference', 'data-sidechat-file-reference': '' },
            h(IconPaperclipOutlineRegular, { size: 14, 'aria-hidden': true }),
            h('span', null, name),
            h('button', {
              type: 'button', 'aria-label': '移除文件引用：' + name,
              disabled: filesLocked, onClick: () => remove(path),
            }, '×'),
          )
        })),
      h('div', { className: 'dsh-sidechat-editor' },
        h('textarea', {
          ...input, className: 'dsh-sidechat-composer-input', rows: 1,
          onKeyDown: event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              void onSubmit()
            }
          },
        }),
        h('span', { className: 'dsh-sidechat-focused-placeholder', 'aria-hidden': true }, input.placeholder),
      ),
      h('div', { className: 'dsh-sidechat-composer-footer' },
        h(ComposerTools, {
          disabled: filesLocked, target,
          onAttach: attach,
          onAdd: paths => onFilesChange([...new Set([...files, ...paths])]),
          onNotice: setFileNotice,
        }),
        target && permission,
        h('span', { role: 'status', className: 'dsh-sidechat-composer-status' }, filesLocked ? status : fileNotice || status),
        h(Tooltip, { label: sendLabel, side: 'top', portal: true },
          h('button', { type: 'submit', disabled, className: 'dsh-sidechat-composer-submit', 'aria-label': sendLabel },
            h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 2, 'aria-hidden': true },
              h('path', { d: sendLabel === '核对提交状态' ? 'M13 7a5 5 0 1 0-1 4M9 7h4V3' : 'M8 15V2M2 8l6-6 6 6' })))),

      ))
    }

    function DraftShell({ draft, onClose, replaceWithChild, visible }) {
      const questionRef = React.useRef(null)
      const autoOpen = React.useRef(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(draft.quoteLocked && !draft.createdChild ? createUnknown : '')
      const [hasText, setHasText] = useState(String(draft.question ?? '').trim() !== '')
      const [quotes, setQuotes] = useState(() => draft.quoteParts ?? (draft.quote ? [draft.quote] : []))
      function changeQuotes(parts) {
        if (draft.quoteLocked || draft.createdChild) return
        draft.quoteParts = parts
        draft.quote = parts.join('\n\n')
        setQuotes(parts)
        persistDrafts()
        questionRef.current?.focus({ preventScroll: true })
      }
      const [files, setFiles] = useState(() => referencePaths(draft.fileReferences))
      const [attachments, setAttachments] = useState(draft.attachments ?? [])
      const [uploadError, setUploadError] = useState('')
      const changeFiles = paths => {
        if (draft.quoteLocked) return
        draft.fileReferences = paths
        setFiles(paths)
        persistDrafts()
      }
      const [contextStatus, setContextStatus] = useState(Object.hasOwn(draft, 'throughSeq') ? 'ready' : 'loading')
      const [createdChild, setCreatedChild] = useState(draft.createdChild ?? null)
      React.useLayoutEffect(() => {
        if (!visible || createdChild !== null) return
        const destination = {
          parentId: draft.sourceSessionId, node: questionRef.current,
          canQuote: () => !draft.quoteLocked && !draft.createdChild && !questionRef.current?.disabled,
          addQuote(text) {
            const parts = draft.quoteParts ?? (draft.quote ? [draft.quote] : [])
            const value = text.replace(/\r\n?/g, '\n').trim()
            changeQuotes(parts.includes(value) ? parts : [...parts, value])
          },
        }
        quoteTargets.add(destination)
        return () => quoteTargets.delete(destination)
      }, [draft, visible, createdChild])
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
        if (canOpen) delete draft.attachments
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
          if (!await replaceWithChild(createdChild)) setError('侧边聊天已创建。请从来源会话的「侧边聊天记录」重新打开。')
        } catch {
          setError('侧边聊天已创建。请从来源会话的「侧边聊天记录」重新打开。')
        }
      }
      React.useEffect(() => {
        if (visible && createdChild !== null && autoOpen.current) void openCreated()
      }, [visible, createdChild])
      const submit = async () => {
        const question = String(questionRef.current?.value ?? '').trim()
        if (busy || draft.quoteLocked || question === '' || contextStatus !== 'ready') return
        setBusy(true); setError('')
        draft.quoteLocked = true
        persistDrafts()
        try {
          setUploadError('')
          let parts
          try { parts = await encodeUploads(attachments) } catch {
            draft.quoteLocked = false
            persistDrafts()
            setUploadError('附件读取失败，未发送。请移除并重新选择。')
            return
          }
          const result = await rpc('create', {
            attachments: parts,
            sidechatId: draft.sidechatId,
            sourceSessionId: draft.sourceSessionId,
            quote: draft.quote,
            question,
            ...(files.length === 0 ? {} : { fileReferences: files }),
            title: draft.title ?? '侧边聊天',
            mode: 'recent',
            throughSeq: draft.throughSeq,
          })
          if (result.status === 'not-submitted') {
            draft.quoteLocked = false
            persistDrafts()
            setUploadError(result.message)
            return
          }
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
            const sameFiles = files.length === 0 && chat.hasFileReferences !== true
              || chat.prompt === appendFileReferences(currentQuestion, files)
            const sameQuestion = chat.question === currentQuestion && sameFiles
            acceptChild(chat, sameQuestion)
            setError(sameQuestion ? '' : '该侧边聊天使用了之前的问题。当前问题仍在草稿中。')
            return
          }
          if (chat?.status === 'promoted' || typeof result?.promotedSessionId === 'string') {
            setError('这个侧边聊天已保存。请从「侧边聊天记录」打开原侧边聊天。')
            return
          }
          if (chat?.status === 'create-failed') {
            draft.quoteLocked = false
            persistDrafts()
            setError('侧边聊天未创建。草稿已保留，可重新发送或新建侧边聊天。')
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
          openDraft(sourceSessionId, quote, undefined, { question: currentQuestion, quoteParts: draft.quoteParts, fileReferences: files, attachments })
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
            h('div', { style: styles.draftEmpty }, '侧边聊天已创建'),
            error === '' ? null : h('div', { role: 'status', style: styles.error }, error),
          ),
          h('div', { style: styles.draftFooter },
            h('button', { type: 'button', style: styles.send, onClick: openCreated }, '打开侧边聊天'),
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
        h(SidechatComposer, {
          kind: 'first', attachments, status: uploadError,
          onAttach: items => {
            if (draft.quoteLocked) return
            draft.attachments = items
            setAttachments(items)
            setUploadError('')
            persistDrafts()
          },
          files, onFilesChange: changeFiles, filesLocked: busy || Boolean(draft.quoteLocked),
          quotes: quotes.length ? quotes.map(text => h(QuoteCard, {
            key: text, text, onRemove: busy || draft.quoteLocked ? undefined : () => changeQuotes(quotes.filter(q => q !== text)),
          })) : null,
          input: {
            ref: questionRef,
            defaultValue: draft.question ?? '',
            disabled: busy,
            'aria-label': '侧边聊天问题',
            placeholder: '基于主会话提问',
            onInput: event => {
              draft.question = event.target.value
              setHasText(event.target.value.trim() !== '')
              persistDrafts()
            },
          },
          disabled: busy || Boolean(draft.quoteLocked) || !hasText || contextStatus !== 'ready',
          sendLabel: busy ? '正在发送…' : '发送问题',
          onSubmit: submit,
        }),
        h('div', { className: 'dsh-sc-status-wrap' }, '发送首问时确定权限与模型'),
      )
    }

    const toolbarActionStyle = { ...styles.toolbarButton, ...styles.toolbarAction, justifyContent: 'center' }

    function actionButton({ id, label, onClick, disabled }, beforeAction) {
      return h('button', {
        key: id, type: 'button', 'data-sidechat-action': id, style: toolbarActionStyle, disabled,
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
      const displacedFocus = React.useRef(null)
      const [inlineCount, setInlineCount] = useState(null)
      const labelKey = actions.map(action => action.label).join('\0')
      React.useLayoutEffect(() => {
        const fit = () => {
          const available = row.current?.getBoundingClientRect().width ?? 0
          if (available === 0 || widths.current === null) return
          const [more, ...items] = Array.from(widths.current.children, item => item.getBoundingClientRect().width)
          const gap = 6
          const required = (count, width) => count * width + Math.max(0, count - 1) * gap
          const setCount = next => {
            const focused = document.activeElement
            if (row.current.contains(focused)) displacedFocus.current = focused
            setInlineCount(next)
          }
          if (required(items.length, Math.max(0, ...items)) <= available) {
            setCount(null)
            return
          }
          let width = more
          let count = 0
          for (const item of items.slice(0, primaryCount)) {
            width = Math.max(width, item)
            if (required(count + 2, width) > available) break
            count += 1
          }
          setCount(count)
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(row.current)
        observer.observe(widths.current)
        return () => observer.disconnect()
      }, [labelKey, primaryCount])
      React.useLayoutEffect(() => {
        const previous = displacedFocus.current
        displacedFocus.current = null
        if (!previous || previous.isConnected || document.activeElement !== document.body) return
        const controls = row.current
        const same = previous.dataset.sidechatAction && controls.querySelector('[data-sidechat-action="' + previous.dataset.sidechatAction + '"]')
        const shown = same && !same.closest('details:not([open])')
        const next = shown ? same : controls.querySelector('summary') ?? controls.querySelector('button:not(:disabled)')
        next?.focus({ preventScroll: true })
      }, [inlineCount, labelKey])
      const count = inlineCount === null ? actions.length : Math.min(inlineCount, actions.length)
      return h('div', { className: 'dsh-sidechat-actions', style: { ...styles.toolbar, position: 'relative' }, role: 'group', 'aria-label': '侧边聊天操作' },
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

    function ChatTabIcon() {
      return h('svg', { 'aria-hidden': true, width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4 5.5h16v10.5H9l-5 4V5.5z' }),
        h('circle', { cx: 9, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 15, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
      )
    }

    function ChildActivity({ childId, session }) {
      const jobs = currentCtx.get('jobs')
      const connection = currentCtx.get('connection').state
      const subscribe = React.useCallback(listener => {
        const releaseSession = session.subscribe(listener)
        const releaseConnection = connection.subscribe(listener)
        const releaseJobs = jobs?.state.subscribe(listener)
        const releaseRoster = jobs?.watchRows(childId)
        return () => {
          releaseSession()
          releaseConnection()
          releaseJobs?.()
          releaseRoster?.()
        }
      }, [childId, session, jobs, connection])
      const activity = React.useSyncExternalStore(subscribe, () => {
        if (connection.getSnapshot() !== 'connected') return ''
        const state = session.getSnapshot()
        if (state.sessionId !== childId || state.removed || state.openState !== 'open') return ''
        if (state.running) return '正在处理本轮'
        const rows = jobs?.state.getSnapshot().rows[childId]
        return rows?.some(job => job.owner === childId && (job.status === 'running' || job.status === 'stopping'))
          ? '后台任务处理中' : ''
      })
      return activity ? h('span', { className: 'dsh-sidechat-tab-activity', role: 'img', 'aria-label': activity, title: activity }) : h(ChatTabIcon)
    }

    function ChildTabActivity({ childId, address, useResource }) {
      const child = useResource(address)?.value
      return child?.kind === 'child' && child.childId === childId
        ? h(ChildActivity, { childId, session: child.session }) : h(ChatTabIcon)
    }

    function SidechatTabTitle({ useTabInfo, useResource }) {
      const info = useTabInfo()
      const parsed = parseAddress(info.tab.contentId)
      let title = info.tab.title
      if (parsed?.kind === 'child') title = childTitles.get(parsed.childId) ?? '侧边聊天'
      if (parsed?.kind === 'draft') title = drafts.get(parsed.sidechatId)?.title ?? '侧边聊天'
      return h('span', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' } },
        h('span', { className: 'dsh-sidechat-tab-icon' },
          parsed?.kind === 'child'
            ? h(ChildTabActivity, { key: parsed.childId, childId: parsed.childId, address: info.tab.contentId, useResource })
            : h(ChatTabIcon),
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
      return h(Tooltip, { label: historyLabel, side: 'bottom', portal: true },
        h(Button, {
          type: 'button', size: 'sm', className: 'dsh-sidechat-history-button',
          'aria-label': historyLabel,
          onClick: () => openSourceResource(sessionId, historyAddress(sessionId)),
        },
        h('span', { className: 'dsh-sidechat-history-icon', 'aria-hidden': true }, h(IconClockOutlineRegular, { size: 14 })),
        h('span', { className: 'dsh-sidechat-history-label' }, historyLabel)),
      )
    }

    function CloseNotice({ sessionId }) {
      const visible = React.useSyncExternalStore(subscribeToCloseNotice, () => closeNoticeSource === sessionId)
      if (!visible) return null
      return h('div', { role: 'group', 'aria-label': '侧边聊天关闭提示', style: styles.closeNotice },
        h('span', { role: 'status' }, '侧边聊天记录已保留'),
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
            else setError('暂时无法读取侧边聊天记录，请重试。')
          },
          error => { if (live) setError(notice(error, '暂时无法读取侧边聊天记录，请重试。')) },
        )
        return () => { live = false }
      }, [parentId, tab.visible, refresh])
      const open = address => {
        try {
          if (openSourceResource(parentId, address, { replaceTab: tab.id })) return
        } catch {}
        setError('侧边聊天暂时无法打开，请重试')
      }
      const persisted = chats ?? []
      const canOpenChild = chat => typeof chat.childId === 'string' && chat.childId.trim() !== ''
        && ['child', 'promoting', 'promoted'].includes(chat.status)
      const visibleDrafts = [...drafts.values()].filter(draft =>
        draft.sourceSessionId === parentId && draftHasContent(draft)
        && !persisted.some(chat => chat.sidechatId === draft.sidechatId && canOpenChild(chat)),
      )
      const rows = persisted.filter(chat => !visibleDrafts.some(draft => draft.sidechatId === chat.sidechatId))
      const archived = rows.filter(chat => chat.lifecycle === 'archived')
      const renderRow = chat => {
        const canOpen = canOpenChild(chat)
        return h('button', {
          key: chat.sidechatId, type: 'button', className: 'dsh-sc-record', disabled: !canOpen,
          onClick: () => {
            rememberChild(chat)
            open(childAddress(chat.childId, parentId, chat.sidechatId))
          },
        },
        h('span', { className: 'dsh-sc-record-title' }, chat.title),
        h('span', { className: 'dsh-sc-record-action' }, !canOpen ? '创建待确认' : chat.lifecycle === 'archived' ? '查看归档' : '打开侧边聊天'),
        )
      }
      return h('div', { style: styles.tab },
        h('div', { style: { padding: 10, overflow: 'auto', display: 'grid', gap: 6, font: '400 13px/20px var(--dsw-font-family, sans-serif)' } },
          error !== '' ? h('div', { role: 'status', style: styles.row },
            h('span', { style: styles.error }, error),
            h('button', { type: 'button', style: styles.toolbarButton, onClick: () => setRefresh(refresh + 1) }, '重试'),
          ) : null,
          error === '' && chats === null ? h('div', { role: 'status', style: styles.statusLine }, '正在读取侧边聊天记录…') : null,
          chats !== null && rows.length === 0 && visibleDrafts.length === 0
            ? h('div', { style: styles.statusLine }, '此主会话暂无侧边聊天。') : null,
          ...visibleDrafts.map(draft => h('button', {
            key: draft.sidechatId, type: 'button', className: 'dsh-sc-record',
            onClick: () => {
              const address = draftAddress(draft.sidechatId)
              if (!tabIsOpen(parentId, address)) {
                draft.title = nextDraftTitle(parentId, tab.id)
                persistDrafts()
              }
              open(address)
            },
          }, h('span', { className: 'dsh-sc-record-title' }, typeof draft.title === 'string'
            ? draft.title.replace(/^侧聊 (?=[1-9]\d*$)/u, draftTitlePrefix) : '侧边聊天'), h('span', { className: 'dsh-sc-record-action' }, '草稿'))),
          ...rows.filter(chat => chat.lifecycle !== 'archived').map(renderRow),
          archived.length === 0 ? null : h('details', null,
            h('summary', { style: { ...styles.statusLine, cursor: 'pointer' } }, `已归档侧边聊天（${archived.length}）`),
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

    function LifecycleConfirmation({ restoring, onClose, onConfirm }) {
      const dialog = React.useRef(null)
      const cancel = React.useRef(null)
      const title = restoring ? '恢复侧边聊天？' : '归档侧边聊天？'
      React.useLayoutEffect(() => {
        const modal = dialog.current
        modal.showModal()
        cancel.current.focus()
        return () => { if (modal.open) modal.close() }
      }, [])
      return h('dialog', { ref: dialog, className: 'dsh-sc-modal', 'aria-label': title, style: styles.dialog, onClose },
        h('h2', { style: styles.dialogTitle }, title),
        h('p', null, restoring ? '可在原会话继续追问。' : '将停止当前回答并清空排队追问。记录保留，归档后只读。'),
        h('div', { style: styles.dialogActions },
          h('button', {
            type: 'button', ref: cancel, style: styles.toolbarButton,
            onClick: () => dialog.current.close(),
          }, '取消'),
          h('button', { type: 'button', style: styles.send, onClick: onConfirm }, restoring ? '恢复' : '归档'),
        ),
      )
    }

    function useLifecycleActions(value, running, visible) {
      const state = useLifecycle(value.sidechatId)
      const [confirmation, setConfirmation] = useState(null)
      const ask = action => trigger => setConfirmation({ action, trigger, sidechatId: value.sidechatId })
      React.useEffect(() => {
        if (!visible || confirmation?.sidechatId !== value.sidechatId) setConfirmation(null)
      }, [visible, value.sidechatId, confirmation])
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
        setConfirmation(null)
        const latest = lifecycles.get(value.sidechatId)
        const current = latest?.record
        if (!visible || confirmation?.sidechatId !== value.sidechatId || changingLifecycle(latest)
          || current?.sourceState !== 'active') return
        if (confirmation.action === 'restore') {
          if (current.lifecycle === 'archived') void requestLifecycle(value, 'restoreSidechat')
        } else if (['active', 'ending'].includes(current.lifecycle)) {
          void requestLifecycle(value, 'endSidechat', { confirm: true })
        }
      }
      const sourceMessage = {
        archived: '来源会话已归档。请先恢复来源会话。',
        missing: '来源会话不存在，侧边聊天只能查看。',
        unknown: '暂时无法核对来源会话。',
      }[record?.sourceState]
      const isActive = lifecycleWritable(state)
      const isArchived = record?.lifecycle === 'archived'
      const isPending = Object.hasOwn(lifecycleNextSteps, record?.lifecycle)
      const stateLabel = record === undefined && !state?.error ? '正在核对侧边聊天状态…' : lifecycleLabels[record?.lifecycle]
      const outcome = record?.lifecycle === 'active' ? lifecycleOutcomes.get(record.lifecycleReason) : undefined
      const busyLabel = {
        stopTurn: '正在停止本轮…', endSidechat: '正在结束并归档…', restoreSidechat: '正在恢复侧边聊天…',
      }[state?.pending]
      const status = busyLabel || [stateLabel, sourceMessage, lifecycleNextSteps[record?.lifecycle], outcome, state?.error]
        .filter(Boolean).join(' ')
      const showRecheck = !changing && (Boolean(state?.error) || isPending || Boolean(sourceMessage))
      const endLabel = isActive ? '结束并归档' : !changing && available && record?.lifecycle === 'ending'
        ? '继续结束并归档' : null
      const actions = [
        endLabel === null ? null : { id: 'archive', label: endLabel, onClick: ask('archive') },
        isActive && running ? {
          id: 'stop', label: '停止本轮', disabled: !Number.isSafeInteger(record.stopTurnSeq),
          onClick: () => {
            if (Number.isSafeInteger(record.stopTurnSeq)) void requestLifecycle(value, 'stopTurn', { turnSeq: record.stopTurnSeq })
          },
        } : null,
        isArchived ? { id: 'restore', label: '恢复侧边聊天', disabled: changing || !available,
          onClick: ask('restore') } : null,
        showRecheck ? { id: 'recheck', label: '核对状态', disabled: Boolean(state?.pending),
          onClick: () => void requestLifecycle(value) } : null,
      ]
      const retention = isArchived ? '归档会保留记录。侧边聊天插件暂不支持单独永久删除侧边聊天。' : ''
      return {
        writable: isActive, actions, status, retention, isArchived,
        confirmation: visible && confirmation?.sidechatId === value.sidechatId ? h(LifecycleConfirmation, {
          restoring: confirmation.action === 'restore', onConfirm: confirm,
          onClose: () => {
            setConfirmation(null)
            restoreActionFocus(confirmation.trigger)
          },
        }) : null,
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
      React.useLayoutEffect(() => {
        const modal = dialog.current
        modal.showModal()
        cancel.current.focus()
        return () => { if (modal.open) modal.close() }
      }, [])
      const isReady = preview.status === 'ready'
      const isPending = preview.status === 'pending'
      const range = snapshotRange(preview.snapshot)
      const canConfirm = isPending || (isReady && preview.available === true && !!preview.workspaceId
        && range !== '' && Number.isSafeInteger(preview.snapshot.throughSeq))
      const detail = isPending ? '保存结果待确认，请核对原保存记录。'
        : !isReady ? preview.message || '完成至少一轮侧边聊天后即可保存。'
          : !canConfirm ? '来源工作区不可用，请恢复后重新检查。' : ''
      return h('dialog', {
        ref: dialog, className: 'dsh-sc-modal', 'aria-label': '保存为独立会话', onClose,
        style: styles.dialog,
      },
        h('h2', { style: styles.dialogTitle }, isPending ? '核对保存' : '保存为独立会话'),
        (isReady || isPending) && h('dl', null,
          h('dt', null, isPending ? '原保存工作区' : '来源工作区'),
          h('dd', null, workspaceLabel(preview)),
          h('dt', null, '快照范围'), h('dd', null, range || '未记录')),
        isReady && h('p', { className: 'dsh-sc-hint' }, '后续追问只保留在原侧边聊天中。'),
        h('div', { role: 'status', style: { ...styles.statusLine, padding: '4px 0' } },
          busy ? '正在处理保存…' : (message || detail),
        ),
        h('div', { style: styles.dialogActions },
          h('button', { type: 'button', ref: cancel, style: styles.toolbarButton, onClick: () => dialog.current.close() }, '取消'),
          canConfirm ? h('button', {
            type: 'button', style: styles.send, disabled: busy || !canConfirm,
            onClick: () => onConfirm(preview.workspaceId),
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
      }, '暂时无法读取可保存的轮次。侧边聊天记录会保留，请重新检查。')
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
      }, '保存结果尚未确认。侧边聊天记录会保留，请核对原保存结果。')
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
      const stop = lifecycle.actions.find(action => action?.id === 'stop')
      const primary = [stop, snapshotAction].filter(Boolean)
      const actions = [...primary, ...lifecycle.actions.filter(action => action !== stop), resultsAvailable ? delivery : null].filter(Boolean)
      const saveDialogOpen = preview !== null && writable
      const savedStatus = saved ? `已保存至 ${workspaceLabel(overview)}` + (range === '' ? '' : ` · ${range}`) : ''
      const status = [lifecycle.status, saveDialogOpen ? '' : message].filter(Boolean).join(' ')
      return h(React.Fragment, null,
        h(SidechatActionRow, { actions, primaryCount: primary.length }),
        (saved || status) && h('div', { className: 'dsh-sc-meta', style: { ...styles.statusLine, overflowWrap: 'anywhere' } },
          status && h('strong', { role: 'status' }, status),
          lifecycle.isArchived && h('details', null, h('summary', null, '归档说明'), lifecycle.retention),
          saved && h('details', null, h('summary', { title: savedStatus }, '已保存'), savedStatus)),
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

    function FollowupComposer({ child, childId, visible, target, permission }) {
      const key = 'dsh-sidechat:followup:' + window.location.origin + ':' + child.sidechatId
      const [draft, setDraft] = useState(() => {
        try {
          if (followupFiles.has(key)) return followupFiles.get(key)
          const stored = JSON.parse(window.sessionStorage.getItem(key) ?? 'null')
          if (typeof stored?.question === 'string') {
            const quotes = Array.isArray(stored.quotes)
              ? stored.quotes.filter(quote => typeof quote === 'string' && quote.trim() !== '') : []
            return { ...stored, quotes, fileReferences: referencePaths(stored.fileReferences) }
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
        if (value.attachments?.length) followupFiles.set(key, value)
        else followupFiles.delete(key)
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
            setFeedback('')
            focusInput()
          },
        }
        followupInputs.set(childId, input)
        const destination = {
          parentId: childParents.get(childId)?.parentSessionId, node: inputRef.current,
          canQuote: () => sidechatWritable(child.sidechatId) && input.canQuote(),
          addQuote: input.addQuote,
        }
        quoteTargets.add(destination)
        return () => {
          quoteTargets.delete(destination)
          if (followupInputs.get(childId) === input) followupInputs.delete(childId)
        }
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
        try {
          let parts
          if (!checkOnly) {
            try { parts = await encodeUploads(current.attachments) } catch {
              setFeedback('附件读取失败，未发送。请移除并重新选择。')
              return
            }
            saveDraft({ ...current, requestId })
          }
          const result = await rpc('followup', {
            sidechatId: child.sidechatId, sourceSessionId: child.parentSessionId, childId,
            question: appendFileReferences([...quoted, question].join('\n\n'), current.fileReferences ?? []),
            requestId, checkOnly, attachments: parts,
          })
          if (result.status === 'accepted') {
            saveDraft({ question: '' })
          } else if (result.status === 'not-submitted') {
            saveDraft({ ...current, requestId: undefined })
            if (current.attachments?.length && result.message) {
              setFeedback(result.message)
              return
            }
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
      const status = feedback || (checkOnly ? '追问状态待确认' : '')
      const filesLocked = busy || checkOnly
      return h(SidechatComposer, {
        kind: 'followup', status, target, permission, attachments: draft.attachments,
        onAttach: items => {
          if (sending.current || draftRef.current.requestId !== undefined || !sidechatWritable(child.sidechatId)) return
          saveDraft({ ...draftRef.current, attachments: items })
          setFeedback('')
        },
        files: draft.fileReferences ?? [], filesLocked,
        onFilesChange: paths => {
          const current = draftRef.current
          if (sending.current || current.requestId !== undefined || !sidechatWritable(child.sidechatId)) return
          saveDraft({ ...current, fileReferences: paths })
          setFeedback('')
        },
        quotes: draft.quotes?.length ? draft.quotes.map(text => h(QuoteCard, { key: text, text, onRemove: filesLocked ? undefined : () => {
          const current = draftRef.current
          if (sending.current || current.requestId !== undefined) return
          saveDraft({ ...current, quotes: (current.quotes ?? []).filter(value => value !== text) })
          setFeedback('')
          focusInput()
        } })) : null,
        input: {
          ref: inputRef, value: draft.question, disabled: busy, readOnly: checkOnly,
          placeholder: '在当前侧边聊天中继续追问', 'aria-label': '在当前侧边聊天中继续追问',
          onChange: event => saveDraft({ ...draftRef.current, question: event.target.value }),
        },
        disabled: busy || draft.question.trim() === '',
        sendLabel: busy ? '正在处理…' : checkOnly ? '核对提交状态' : '发送追问',
        onSubmit: submit,
      })
    }

    function ConversationSlotPanel({ sessionId, useProjection, useSession, useConversation, useSessions, renderFactorySlot, visible }) {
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
        const block = { reason: '请使用侧边聊天追问输入框' }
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
        'data-sidechat-child': sessionId, 'data-sc-writable': String(Boolean(identity && lifecycleWritable(state))),
        style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 },
      },
        identity === undefined ? null : h(ChildToolbar, { value: identity, running: session.running, visible }),
        h(EmbeddedInput.Provider, { value: identity && { identity, child, visible, running: session.running, writable: lifecycleWritable(state) } },
          h('div', { style: { display: 'flex', flex: 1, minHeight: 0 } }, content)),
        identity && h(DraftNotice, { sessionId: identity.parentId, actorId: sessionId }),
        identity && h(HandoffInbox, { key: sessionId, actorId: sessionId, sourceId: identity.parentId, running: session.running, visible }),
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
        return h('div', { style: { padding: 16, color: 'var(--dsw-alias-label-secondary, #6b6b66)', fontSize: 13 } }, '侧边聊天加载中…')
      }
      if (value.kind === 'missing') {
        return h('div', { style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
          h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b6b66)' } }, '这个侧边聊天草稿已失效（页面已刷新）。请使用标签栏的关闭按钮，再重新打开侧边聊天。'),
        )
      }
      if (value.kind === 'draft') {
        return pane(h(DraftShell, {
          draft: value, onClose: closeTab, visible: info.tab.visible,
          replaceWithChild: async child => {
            const reference = currentCtx.sessions.retain({
              parentSessionId: child.parentSessionId, childSessionId: child.childId, mode: 'continuable',
            }, { source: 'sidechat', facets: { conversation: true }, signal: info.tab.signal })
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
        return pane(h(SourceHistory, { parentId: value.parentId, tab: info.tab }))
      }
      if (value.kind === 'unavailable') {
        return pane(
          h(ChildToolbar, { value, visible: info.tab.visible, resultsAvailable: false }),
          h('div', { style: styles.statusLine, role: 'status' },
            '暂时无法读取侧边聊天正文。请关闭标签后，从来源会话的「侧边聊天记录」重试。',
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

    // rc.1 presents spawn prompts as collapsed task notifications. Only project
    // a verified side-chat activation in the chat view. Leave durable attribution,
    // other agents, normal messages, and trajectory rendering alone.
    const initialQuestionView = {
      kind: 'sidechat-first-question',
      target: 'chat',
      match(event) {
        if (event.type !== 'user/message' || event.surfaceOp !== 'append') return null
        const { id, source, content } = event.data
        if (source?.kind !== 'agent-message' || source.form !== 'relay'
          || !firstReceipts.has(id) || firstReceipts.get(id) !== source.senderSessionId
          || content?.[0]?.type !== 'text' || content[0].text !== 'Agent lead sent a message: '
          || content[1]?.type !== 'text') return null
        return { id, role: 'start', exclusive: true }
      },
      start(_context, { event }) {
        return { kind: 'user', seq: event.seq, time: event.time,
          source: event.data.source, content: event.data.content.slice(1) }
      },
      update: context => context.state,
      buildViewNode(context) {
        if (!context.start || !context.state) return null
        return { key: context.key, id: context.id, kind: 'user', target: 'chat',
          anchorSeq: context.state.seq, location: context.start.location,
          visibility: 'visible', groupTree: 'exchange', data: context.state }
      },
    }

    function apply(ctx) {
      currentCtx = ctx
      ctx.uiConversation.events?.register(initialQuestionView)
      restoreOpenDraftTitles()
      ctx.effect(() => {
        const css = document.createElement('style')
        css.textContent = composerCss
        document.head.append(css)
        return () => css.remove()
      }, 'sidechat: composer styles')
      ctx.effect(() => () => deliveryDialog?.close(), 'sidechat: delivery confirmation')
      ctx.effect(() => ctx.resources.register({
        protocol: 'sidechat',
        async *open(address, { signal }) {
          const parsed = parseAddress(address)
          if (parsed === undefined) {
            console.warn('[sidechat] Invalid sidechat address')
            throw new Error('暂时无法打开侧边聊天。请关闭标签，并从来源会话的「侧边聊天记录」重试。')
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
            // rc.1 retains transport separately from conversation projection. Keep the
            // latter for this tab's lifetime, including when restored from history.
            if (!childParents.has(parsed.childId)) {
              // A cold restored tab has no in-memory receipt yet. Failure leaves
              // the native task notification and never prevents transcript access.
              const source = await rpc('resolveSource', { sessionId: parsed.childId }).catch(() => null)
              if (signal.aborted) return
              if (source?.sidechatId === parsed.sidechatId && source.sourceSessionId === parsed.parent) {
                rememberChild({ ...source, childId: parsed.childId, parentSessionId: parsed.parent })
              }
            }
            reference = ctx.sessions.retain({
              parentSessionId: parsed.parent,
              childSessionId: parsed.childId,
              mode: 'continuable',
            }, { source: 'sidechat', facets: { conversation: true }, signal })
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
                reference, session: binding.session,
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
          if (parsed === undefined) return '侧边聊天'
          if (parsed.kind === 'draft') return drafts.get(parsed.sidechatId)?.title ?? '侧边聊天'
          if (parsed.kind === 'history') return historyLabel
          return childTitles.get(parsed.childId) ?? '侧边聊天'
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
        if (draft !== undefined && !draftHasContent(draft)) {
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
      ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left', id: 'sidechat-followup', order: 101,
      }, EmbeddedFollowup)), 'sidechat: protected followup')

      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'sidechat-close-notice',
        order: 100,
      }, CloseNotice)), 'sidechat: close notice')
      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'sidechat-handoffs', order: 101,
      }, MainHandoffInbox)), 'sidechat: handoff review')

      ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions',
        id: 'sidechat-history',
        order: 100,
      }, SourceHistoryButton)), 'sidechat: source history')
    }

    return { name: 'dsh-sidechat', inject: ['connection', 'slots', 'sessions', 'contextMenus', 'uiConversation', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs', 'resources'], apply }
  },
})
