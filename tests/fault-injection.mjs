// Fault-injection checks for the sidechat Host.
// Run: node tests/fault-injection.mjs
import { mkdtemp, mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { apply } from '../index.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function baseChat(overrides = {}) {
  return {
    sidechatId: 's1',
    parentSessionId: 'p1',
    childId: 'c1',
    title: '侧边聊天 1',
    cwd: null,
    mode: 'recent',
    question: 'q1',
    prompt: 'q1',
    createdAt: Date.now(),
    status: 'child',
    messageId: null,
    ...overrides,
  }
}

async function createHarness(chats, options = {}) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-sidechat-test-'))
  const profile = 'test'
  const indexDir = join(home, 'sidechat', profile)
  await mkdir(indexDir, { recursive: true })
  await writeFile(join(indexDir, 'index.json'), JSON.stringify({ version: 1, chats,
    pendingCascadeDeletes: options.pendingCascadeDeletes,
  }, null, 2), 'utf8')
  const oldHome = process.env.DSH_HOME
  const oldProfile = process.env.DSH_PROFILE
  process.env.DSH_HOME = home
  process.env.DSH_PROFILE = profile

  const calls = {
    activation: 0, createRoot: 0, attach: 0, followup: [], prompts: [], continuations: [], roots: [], resumes: [],
    archive: [], restore: [], cancel: [], nativeAdmission: [], warnings: [],
  }
  const cleanups = []
  const hangResolvers = []
  const listeners = new Map()
  let runtimeContext
  let rpcHandler
  let transferTool
  let toolGuard
  const agents = new Map()
  const events = new Map()
  const headers = new Map(Object.entries(options.headers ?? {}))
  const archived = [...(options.archived ?? [])]
  const workspace = {
    id: 'w1',
    name: '来源工作区',
    path: options.workspacePath ?? (options.workspaceMissing === true ? join(home, 'missing') : home),
    sessionIds: [...(options.workspaceMembers ?? [])],
    attachSession: async sessionId => {
      calls.attach += 1
      if (options.attachError) throw new Error('attach failed')
      if (!workspace.sessionIds.includes(sessionId)) workspace.sessionIds.push(sessionId)
    },
  }
  const workspaces = options.workspaces ?? [workspace]
  if (options.alternateWorkspace) {
    const alternate = { id: 'w2', name: '另一个工作区', path: join(home, 'alternate'), sessionIds: [] }
    await mkdir(alternate.path)
    alternate.attachSession = async sessionId => {
      calls.attach += 1
      if (!alternate.sessionIds.includes(sessionId)) alternate.sessionIds.push(sessionId)
    }
    workspaces.push(alternate)
  }
  const parent = {
    id: 'p1',
    session: { header: { cwd: null } },
    status: 'idle',
    followup: message => {
      const durable = JSON.parse(readFileSync(join(indexDir, 'index.json'), 'utf8'))
      const entry = durable.chats.flatMap(chat => chat.deliveries ?? []).find(item => item.messageId === message.id)
      assert.equal(entry?.status, 'dispatching', 'attempt must be durable before native followup')
      calls.followup.push(message)
      if (options.deliveryQueue) {
        const history = events.get('p1') ?? []
        history.push({
          type: 'agent/inbox/spliced',
          data: { target: 'next-turn', start: calls.followup.length - 1, inserted: [message] },
        })
        events.set('p1', history)
      }
      if (options.deliveryUnknown) throw new Error('native result was lost')
    },
  }
  agents.set('p1', parent)
  if (!options.childOffline) agents.set('c1', { session: {}, status: options.childStatus ?? 'idle' })
  if (options.sourceOffline === true) agents.delete('p1')

  if (options.childEvents !== undefined) events.set('c1', options.childEvents)
  for (const [id, value] of Object.entries(options.events ?? {})) events.set(id, value)
  const append = (id, type, data) => {
    const history = events.get(id) ?? []
    history.push({ seq: history.length, type, data })
    events.set(id, history)
  }
  let resolveIdle
  if (options.nativeLifecycle === true) {
    headers.set('c1', { id: 'c1', origin: 'subagent', parentSession: 'p1', createdAt: 101 })
    const child = agents.get('c1')
    if (child !== undefined) {
      const readHistory = () => events.get('c1') ?? []
      child.session = {
        header: headers.get('c1'),
        get seq() { return readHistory().length },
        eventAt: seq => readHistory()[seq],
      }
      child.cancel = (cause, cancelOptions) => {
        calls.cancel.push({ cause, keepInbox: cancelOptions?.keepInbox === true })
        if (options.cancelError) throw new Error('cancel rejected')
        if (options.holdCancel) return
        if (cancelOptions?.keepInbox !== true) {
          const counts = new Map()
          for (const event of readHistory()) {
            if (event.type !== 'agent/inbox/spliced') continue
            const { target, removedCount = 0, inserted } = event.data
            counts.set(target, (counts.get(target) ?? 0) - removedCount + inserted.length)
          }
          for (const [target, count] of counts) {
            if (count > 0) append('c1', 'agent/inbox/spliced', { target, start: 0, removedCount: count, inserted: [] })
          }
        }
        if (child.status === 'running') {
          const turn = readHistory().findLast(event => event.type === 'turn/start').data.turn
          append('c1', 'turn/end', { turn, reason: { kind: 'aborted', reason: cause } })
          child.status = 'idle'
        }
        if (options.cancelReceiptLost) throw new Error('cancel receipt lost')
      }
      child.whenIdle = () => options.holdCancel
        ? new Promise(resolve => { resolveIdle = resolve })
        : Promise.resolve()
    }
  }
  class NativeManager {
    resident = new Map(options.resident ?? [])
    async materialize(inputs) {
      return { delivery: inputs.delivery ?? 'parent', ancestors: inputs.ancestors }
    }
    submitAdmitted(activation, content, deliveryOptions, parent) {
      calls.nativeAdmission.push({ activation, content, deliveryOptions, parent })
      return 'native-receipt'
    }
  }
  const manager = new NativeManager()
  const persistence = options.cascadePersistence === true ? {
    stat: async id => {
      if (options.cascadeStat !== undefined) return options.cascadeStat(id)
      return events.has(id) ? { header: headers.get(id) ?? { id } } : undefined
    },
  } : undefined
  const sessions = { get: id => options.liveSessions?.[id] ?? agents.get(id)?.session }
  const ctx = {
    get: name => name === 'attachments' ? options.attachments : name === 'sessionPersistence' ? persistence : name === 'sessions' ? sessions : undefined,
    logger: { info() {}, warn: message => calls.warnings.push(message) },
    effect: fn => {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    on: (name, listener) => { listeners.set(name, listener) },
    systemPrompt: {
      getContextOrder: () => 120,
      context: contribution => { runtimeContext = contribution.text },
    },
    tools: {
      register: (definition, options) => { transferTool = { definition, options } },
      guard: fn => { toolGuard = fn; return () => { toolGuard = undefined } },
    },
    extend: value => ({
      ...value,
      connection: {
        rpc: {
          handle: (_path, handler) => {
            rpcHandler = handler
            return () => { rpcHandler = undefined }
          },
        },
      },
    }),
    webServer: {},
    agents: {
      get: id => agents.get(id),
      create: async (request) => {
        const { sessionId } = request
        calls.createRoot += 1
        calls.roots.push(structuredClone(request))
        if (options.rootCreateError) throw new Error('root create failed')
        const agent = { session: {}, status: 'idle' }
        agents.set(sessionId, agent)
        events.set(sessionId, structuredClone(request.seed))
        return { agent, dispose: async () => {} }
      },
      resume: async ({ resumeSessionId }) => {
        calls.resumes.push(resumeSessionId)
        if (options.resumeError) throw new Error('resume failed')
        const agent = agents.get(resumeSessionId) ?? { session: {}, status: 'idle' }
        agents.set(resumeSessionId, agent)
        return { agent, dispose: async () => {} }
      },
    },
    subagents: {
      manager,
      prompt: async request => {
        calls.continuations.push(request)
        if (options.followupRefusal) throw Object.assign(new Error('provider refused'), { code: 'subagent/delivery-unavailable' })
        const activation = manager.resident.get(request.childSessionId) ?? await manager.materialize({
          kind: 'local', childId: request.childSessionId, ancestors: options.restoredAncestors ?? ['p1'],
        })
        const id = 'followup-' + calls.continuations.length
        assert.equal(activation.delivery, 'caller')
        const history = events.get(request.childSessionId) ?? []
        history.push({
          type: 'agent/inbox/spliced',
          data: { inserted: [{ id, source: { kind: 'user', rpcId: request.requestId }, content: request.content }] },
        })
        events.set(request.childSessionId, history)
        if (options.dropFollowupReceipt) throw new Error('connection response was lost')
        return { messageId: id }
      },
      startActivation: async ({ childId, parent, prompt, label }) => {
        calls.activation += 1
        if (options.activationError) throw new Error('activation failed')
        const child = { id: childId, status: 'idle' }
        agents.set(childId, child)
        calls.prompts.push({
          prompt,
          context: runtimeContext({ agent: child }),
          sourceContext: runtimeContext({ agent: parent }),
          otherContext: runtimeContext({ agent: { id: 'other-child' } }),
        })
        if (options.activationReceiptLost) {
          headers.set(childId, { id: childId, origin: 'subagent', parentSession: parent.id, createdAt: 101 })
          headers.set(parent.id, { id: parent.id })
          append(parent.id, 'subagent/catalog', {
            version: 3, mode: 'continuable', childId, childCreatedAt: 101, label,
          })
          append(childId, 'subagent/descriptor', { version: 3, mode: 'continuable', provider: 'spawn', label })
          append(childId, 'agent/inbox/spliced', {
            target: 'next-turn', start: 0, inserted: [{ id: 'm1', content: prompt, source: { kind: 'user' } }],
          })
          throw new Error('startActivation receipt lost')
        }
        events.set(childId, [{
          type: 'user/message',
          data: { id: 'm1', content: prompt, source: { kind: 'user' } },
        }])
        return { messageId: 'm1', result: options.activationResult ?? Promise.resolve() }
      },
    },
    workspaceRegistry: {
      archivedSessionIds: archived,
      archiveSession: async id => {
        calls.archive.push(id)
        if (!archived.includes(id)) archived.push(id)
        if (options.archiveReceiptLost) throw new Error('archive receipt lost')
      },
      unarchiveSession: async id => {
        calls.restore.push(id)
        archived.splice(archived.indexOf(id), 1)
      },
      list: () => workspaces,
      get: id => workspaces.find(item => item.id === id),
      create: async () => { throw new Error('auto workspace create is forbidden') },
    },
    sessionQuery: {
      readSession: async sessionId => {
        if (options.beforeRead !== undefined) await options.beforeRead(sessionId)
        if (options.readHang === sessionId) return new Promise(resolve => { hangResolvers.push(resolve) })
        if (events.has(sessionId)) return {
          session: headers.get(sessionId) ?? { id: sessionId },
          inheritedEventCount: options.inheritedEventCounts?.[sessionId] ?? 0,
          events: events.get(sessionId),
        }
        if (sessionId === 'p1' && !options.sourceMissing) return []
        const error = new Error('not found')
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
        throw error
      },
    },
    approval: {
      effectivePolicy: () => 'never',
      setPolicy: () => {},
    },
    agentDefaultModel: { currentSelection: () => undefined },
  }
  apply(ctx)
  assert.equal(typeof rpcHandler, 'function', 'RPC handler registered')

  const call = async (method, payload) => {
    const response = await rpcHandler(method, payload)
    if (response?.ok !== true) throw new Error(response?.error?.message ?? 'RPC failed')
    return response.value
  }
  const cleanup = async () => {
    for (const resolve of hangResolvers.splice(0)) resolve([])
    for (const fn of [...cleanups].reverse()) {
      try { await fn() } catch {}
    }
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    if (oldProfile === undefined) delete process.env.DSH_PROFILE
    else process.env.DSH_PROFILE = oldProfile
    await rm(home, { recursive: true, force: true })
  }
  return {
    call,
    rawCall: rpcHandler,
    cleanup,
    calls,
    openSource: () => agents.set('p1', parent),
    indexDir,
    events,
    append,
    archived,
    agent: id => agents.get(id),
    resolveIdle: () => resolveIdle?.(),
    workspaces,
    manager,
    transferTool: () => transferTool,
    guardTool: (name, id) => toolGuard?.({ name, agent: { id } }),
    contextFor: id => runtimeContext({ agent: { id } }),
    endTurn: id => listeners.get('session/event')({ id }, { type: 'turn/end' }),
    confirmCascade: receipt => {
      const listener = listeners.get('sidechat/cascade-delete-confirmed')
      assert.equal(typeof listener, 'function', 'Host cascade confirmation listener registered')
      return listener(receipt)
    },
    preStep: id => listeners.get('agent/pre-step')({ agent: { id } }, () => 'run'),
  }
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('handoff proposal uses the native actor, rejects unrelated and stale targets, and cancels without sending', async () => {
  const h = await createHarness([baseChat(), baseChat({ sidechatId: 's2', childId: 'c2' }),
    baseChat({ sidechatId: 'sb', parentSessionId: 'pb', childId: 'cb' })], { nativeLifecycle: true, childEvents: [] })
  try {
    await h.call('health')
    const actor = { id: 'p1', session: { id: 'p1', header: { id: 'p1' } } }
    const exec = { agent: actor, callId: 'same-call', signal: new AbortController().signal }
    const tool = h.transferTool()
    assert.equal(tool.options.when({ agent: { id: 'bad', session: { id: 'bad', header: { id: 'bad' } } } }), false)
    await assert.rejects(tool.definition.execute({ text: 'proposal', targetId: 'cb' }, exec))
    await Promise.all([1, 2].map(() => tool.definition.execute({ text: 'proposal' }, exec)))
    const binding = { actorId: 'p1', sourceId: 'p1' }
    const list = await h.call('handoffList', binding)
    assert.equal(list.length, 1)
    const row = list[0], req = { ...binding, id: row.id, revision: row.revision, targetId: 'cb', text: 'edited' }
    assert.deepEqual(row.choices.map(v => v.id), ['c1','c2'])
    await assert.rejects(h.call('handoffConfirm', req))
    await assert.rejects(h.call('handoffConfirm', { ...req, actorId: 'pb', targetId: 'c1' }))
    assert.equal((await h.call('handoffCancel', req)).status, 'cancelled')
    await assert.rejects(h.call('handoffConfirm', { ...req, targetId: 'c1' }))
    assert.equal(h.calls.continuations.length + h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('offline or archived child remains unsent and never creates, wakes or substitutes another child', async () => {
  const h = await createHarness([baseChat()], { childOffline: true, childEvents: [], headers: { c1: { id:'c1', origin:'subagent', parentSession:'p1' } } })
  try {
    await h.call('health')
    const binding = { actorId: 'p1', sourceId: 'p1' }
    await h.transferTool().definition.execute({ text: 'one' }, { agent: { id:'p1', session:{id:'p1',header:{id:'p1'}} },
      callId:'offline', signal:new AbortController().signal })
    const [row] = await h.call('handoffList', binding)
    const req = { ...binding, id:row.id, revision:row.revision, targetId:'c1', text:'final' }
    const offline = await h.call('handoffConfirm', req)
    assert.equal(offline.status, 'not-sent')
    h.archived.push('c1')
    const denied = await h.call('handoffConfirm', { ...req, revision:offline.revision })
    assert.equal(denied.status, 'not-sent')
    assert.equal(h.calls.activation + h.calls.restore.length + h.calls.continuations.length, 0)
    assert.equal((await h.call('handoffList', binding)).length, 1)
  } finally { await h.cleanup() }
})

test('two concurrent confirmations admit once, preserve edited bytes, and reconcile the same native queue item', async () => {
  const h = await createHarness([baseChat()], { nativeLifecycle:true, childEvents:[], events:{p1:[]}, deliveryQueue:true, deliveryUnknown:true })
  try {
    await h.call('health')
    const binding={actorId:'c1',sourceId:'p1'}
    await h.transferTool().definition.execute({text:'draft'}, {agent:{id:'c1',session:{id:'c1',header:{id:'c1',origin:'subagent',parentSession:'p1'}}},
      callId:'up',signal:new AbortController().signal})
    const [row]=await h.call('handoffList',binding)
    const req={...binding,id:row.id,revision:row.revision,targetId:'p1',text:'edited'}
    const result=await Promise.allSettled([h.call('handoffConfirm',req), h.call('handoffConfirm',req)])
    assert.equal(result.filter(v=>v.status==='fulfilled').length,1)
    const unknown=result.find(v=>v.status==='fulfilled').value
    assert.equal(unknown.status,'unknown')
    assert.equal(h.calls.followup.length,1)
    const message=h.calls.followup[0]
    assert.equal(message.content[0].text,'【侧边聊天回传】\n'+row.prefix+'edited')
    const queued=await h.call('handoffCheck',{...req,revision:unknown.revision})
    assert.equal(queued.status,'queued')
    h.append('p1','user/message',message)
    const received=await h.call('handoffCheck',{...req,revision:queued.revision})
    assert.equal(received.status,'received')
    assert.equal(received.messageId,message.id)
    assert.equal(h.calls.followup.length,1)
  } finally { await h.cleanup() }
})

test('handoff reservation write failure proves unsent, preserves the proposal, and verifies exact parent message identity', async () => {
  const h = await createHarness([baseChat()], { nativeLifecycle:true, childEvents:[], events:{p1:[]}, deliveryUnknown:true })
  try {
    await h.call('health')
    const binding={actorId:'c1',sourceId:'p1'}
    await h.transferTool().definition.execute({text:'safe'}, {agent:{id:'c1',session:{id:'c1',header:{id:'c1',origin:'subagent',parentSession:'p1'}}},
      callId:'write-test',signal:new AbortController().signal})
    const [row]=await h.call('handoffList',binding)
    const req={...binding,id:row.id,revision:row.revision,targetId:'p1',text:'reviewed'}
    const path=join(h.indexDir,'index.json'), backup=join(h.indexDir,'hold.json')
    await rename(path,backup)
    await mkdir(path)
    try {
      await assert.rejects(h.call('handoffConfirm',req), /尚未发出/)
      assert.equal(h.calls.followup.length,0)
      assert.equal((await h.call('handoffList',binding))[0].status,'pending')
    } finally { await rmdir(path); await rename(backup,path) }
    const uncertain=await h.call('handoffConfirm',req)
    const message=h.calls.followup[0]
    h.append('p1','user/message',{...message,id:'unrelated-native-id'})
    const unmatched=await h.call('handoffCheck',{...req,revision:uncertain.revision})
    assert.equal(unmatched.status,'unknown')
    h.append('p1','user/message',message)
    const received=await h.call('handoffCheck',{...req,revision:unmatched.revision})
    assert.equal(received.messageId,message.id)
    assert.equal(h.calls.followup.length,1)
  } finally { await h.cleanup() }
})

const deliveryRequest = { sidechatId: 's1', childId: 'c1', targetSessionId: 'p1', messageId: 'd1', text: 'done' }
const deliveryCheck = { sidechatId: 's1', messageId: 'd1' }

const followupRequest = {
  sidechatId: 's1', childId: 'c1', sourceSessionId: 'p1',
  requestId: '00000000-0000-4000-8000-000000000001', question: '继续解释',
}

function completedRound(turn, question, answer, reason = 'completed') {
  return [
    { type: 'turn/start', data: { turn } },
    { type: 'step/start', data: { turn, step: 1 } },
    {
      type: 'user/message', surfaceOp: 'append',
      data: { id: 'm' + turn, source: { kind: 'user' }, content: [{ type: 'text', text: question }] },
    },
    {
      type: 'assistant/message', surfaceOp: 'append',
      data: { turn, step: 1, message: { content: [{ type: 'text', text: answer }] }, stream: [] },
    },
    { type: 'step/end', data: { turn, step: 1 } },
    { type: 'turn/end', data: { turn, reason: { kind: reason } } },
  ]
}

function numberedHistory(events) {
  return events.map((event, seq) => ({ seq, time: 100 + seq, ...event }))
}

test('cold followups target the same child and do not alter unrelated activation delivery', async () => {
  const h = await createHarness([baseChat()])
  try {
    const result = await h.call('followup', followupRequest)
    assert.deepEqual(result, { status: 'accepted', messageId: 'followup-1' })
    assert.equal(h.calls.continuations[0].childSessionId, 'c1')
    assert.equal(h.calls.continuations[0].delivery, 'queue')
    assert.deepEqual(await h.call('followup', followupRequest), result)
    assert.equal(h.calls.continuations.length, 1)
    assert.equal(h.calls.activation, 0)
    assert.equal(h.calls.followup.length, 0)
    assert.equal((await h.manager.materialize({ kind: 'local', childId: 'other', ancestors: ['p1'] })).delivery, 'parent')
    await assert.rejects(async () => h.manager.materialize({ kind: 'local', childId: 'c1', ancestors: ['p2'] }), /来源不一致/)
    assert.match(h.guardTool('send_message', 'c1'), /当前侧聊/)
    assert.equal(h.guardTool('send_message', 'p1'), undefined)
    assert.equal(h.guardTool('read_file', 'c1'), undefined)
    h.manager.resident.set('nested', { ancestors: ['p1', 'c1'] })
    assert.match(h.guardTool('send_message', 'nested'), /当前侧聊/)
  } finally { await h.cleanup() }
  assert.equal(Object.hasOwn(h.manager, 'materialize'), false)
})

test('lost followup receipt is recovered from the child inbox without dispatching again', async () => {
  const h = await createHarness([baseChat()], { dropFollowupReceipt: true })
  try {
    assert.deepEqual(await h.call('followup', { ...followupRequest, checkOnly: true }), { status: 'not-submitted' })
    assert.equal(h.calls.continuations.length, 0)
    assert.deepEqual(await h.call('followup', followupRequest), { status: 'unknown' })
    assert.deepEqual(await h.call('followup', { ...followupRequest, checkOnly: true }), {
      status: 'accepted', messageId: 'followup-1',
    })
    assert.equal(h.calls.continuations.length, 1)
  } finally { await h.cleanup() }
})

test('followup refuses a mismatched source, a foreign adapter, and a parent-delivery resident', async () => {
  const h = await createHarness([baseChat()], { resident: [['c1', { delivery: 'parent' }]] })
  try {
    await assert.rejects(h.call('followup', { ...followupRequest, sourceSessionId: 'p2' }), /无法确认原侧聊/)
    assert.match((await h.call('followup', followupRequest)).message, /旧的运行状态/)
    h.manager.resident.clear()
    h.manager.materialize = async () => ({ delivery: 'parent' })
    assert.match((await h.call('followup', followupRequest)).message, /追问尚未提交.*问题已保留/)
    assert.match(h.calls.warnings.at(-1), /接口已改变/)
    assert.equal(h.calls.continuations.length, 0)
  } finally { await h.cleanup() }
})

test('confirmed pre-admission refusal leaves a retryable draft without reporting acceptance', async () => {
  const h = await createHarness([baseChat()], { followupRefusal: true })
  try {
    const first = await h.call('followup', followupRequest)
    assert.equal(first.status, 'not-submitted')
    assert.match(first.message, /问题已保留/)
    assert.deepEqual(await h.call('followup', { ...followupRequest, checkOnly: true }), first)
    assert.equal(h.calls.continuations.length, 1)
    assert.equal(h.events.has('c1'), false)
  } finally { await h.cleanup() }
})

test('reserved create is not auto-started, then user create succeeds', async () => {
  const h = await createHarness([baseChat({ status: 'creating', phase: 'reserved' })])
  try {
    const list = await h.call('list', {})
    assert.equal(list.chats.length, 1)
    assert.equal(h.calls.activation, 0, 'reserved must not auto-create')
    const created = await h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    })
    assert.equal(typeof created.childId, 'string')
    assert.notEqual(created.childId, '')
    assert.equal(h.calls.activation, 1, 'user create starts exactly once')
  } finally { await h.cleanup() }
})

test('activating unknown does not auto-create or adopt without first prompt', async () => {
  const h = await createHarness([baseChat({ status: 'creating', phase: 'activating' })])
  try {
    const list = await h.call('list', {})
    assert.equal(list.chats.length, 1)
    await assert.rejects(h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    }))
    assert.equal(h.calls.activation, 0, 'unknown activating must not create a new child')
  } finally { await h.cleanup() }
})

test('promote with unknown root does not create a second root', async () => {
  const h = await createHarness([
    baseChat({
      status: 'child',
      promotingRootId: 'r1',
      promotingWorkspaceId: 'w1',
      phase: 'creating-root',
    }),
  ])
  try {
    await h.call('list', {})
    assert.equal(h.calls.createRoot, 0)
    await assert.rejects(h.call('promote', { sidechatId: 's1' }))
    assert.equal(h.calls.createRoot, 0, 'unknown root must not be replaced')
    assert.equal(h.calls.attach, 0, 'startup must not auto-attach')
  } finally { await h.cleanup() }
})

test('legacy queued operations keep their identity without re-dispatching after a new confirmation', async () => {
  const oldId = 'sel-846840d7' // previous client FNV id for s1 and "done"
  const h = await createHarness([
    baseChat({ deliveries: [{ messageId: oldId, status: 'queued', targetSessionId: 'p1', textHash: 4 }] }),
  ])
  try {
    const existing = await h.call('deliver', deliveryRequest)
    assert.deepEqual(existing, { messageId: oldId, status: 'unknown', targetSessionId: 'p1' })
    assert.deepEqual(await h.call('deliver', { ...deliveryRequest, messageId: oldId }), existing)
    assert.equal(h.calls.followup.length, 0)
    assert.equal((await h.call('deliver', { ...deliveryRequest, text: 'else' })).status, 'queued',
      'the old stored text length is not a content match')
  } finally { await h.cleanup() }
})

test('promote does not attach to a different Workspace without evidence', async () => {
  const rootEvents = [{ type: 'user/message', data: { content: [{ type: 'text', text: 'q1' }] } }]
  const h = await createHarness([
    baseChat({
      status: 'child',
      promotingRootId: 'r1',
      phase: 'creating-root',
    }),
  ], { events: { r1: rootEvents } })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('promote', { sidechatId: 's1' }))
    assert.equal(h.calls.attach, 0, 'must not auto-attach without root membership or explicit choice')
    assert.equal(h.calls.createRoot, 0)
  } finally { await h.cleanup() }
})

test('default save reuses the recorded original Workspace after attach failure', async () => {
  const rootEvents = [{ type: 'user/message', data: { content: [{ type: 'text', text: 'q1' }] } }]
  const h = await createHarness([
    baseChat({
      status: 'child',
      promotingRootId: 'r1',
      promotingWorkspaceId: 'w1',
      phase: 'creating-root',
    }),
  ], { events: { r1: rootEvents } })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('promote', { sidechatId: 's1' }), /来源工作区/)
    assert.equal(h.calls.attach, 0)
    h.workspaces[0].sessionIds.push('p1')
    const result = await h.call('promote', { sidechatId: 's1' })
    assert.equal(typeof result.promotedSessionId, 'string')
    assert.equal(h.calls.attach, 1)
    assert.equal(h.calls.createRoot, 0)
  } finally { await h.cleanup() }
})

test('save needs a completed round and confirmation of the same Workspace and range', async () => {
  const complete = numberedHistory(completedRound(1, 'q1', 'a1'))
  const h = await createHarness([baseChat()], {
    childEvents: complete.slice(0, -1),
    childStatus: 'running',
    workspaceMembers: ['p1'],
  })
  try {
    const sidechat = { sidechatId: 's1' }
    assert.equal((await h.call('promotePreview', sidechat)).status, 'not-ready')
    await assert.rejects(h.call('promote', { ...sidechat, workspaceId: 'w1', throughSeq: 4 }), /已完成轮次/)
    h.events.set('c1', complete)
    const preview = await h.call('promotePreview', sidechat)
    assert.equal(preview.status, 'ready')
    assert.deepEqual(preview.snapshot, { throughSeq: 5, completedTurns: 1 })
    assert.equal(preview.workspaceId, 'w1')
    assert.deepEqual(preview.workspaces.map(({ id, name, available }) => [id, name, available]), [
      ['w1', '来源工作区', true],
    ])
    await assert.rejects(h.call('promote', { ...sidechat, workspaceId: 'w1' }), /确认来源工作区和快照范围/)
    await assert.rejects(h.call('promote', { ...sidechat, throughSeq: 5 }), /确认来源工作区和快照范围/)
    await assert.rejects(h.call('promote', { ...sidechat, workspaceId: 'wrong', throughSeq: 5 }), /来源工作区/)
    assert.equal(h.calls.createRoot, 0)
    assert.equal(h.calls.attach, 0)
  } finally { await h.cleanup() }
})

test('save freezes the confirmed completed turns even after more progress, without an inbox or child identity', async () => {
  const first = completedRound(1, 'q1', 'a1')
  first.splice(3, 0, {
    type: 'system/message', surfaceOp: 'append',
    data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'original system' }] } },
  })
  const queued = {
    type: 'agent/inbox/spliced',
    data: { target: 'next-turn', start: 0, inserted: [{ id: 'future', content: [{ type: 'text', text: 'queued-only' }] }] },
  }
  const aborted = completedRound(2, 'discarded question', 'interrupted answer', 'aborted')
  const third = completedRound(3, 'q3', 'a3')
  const events = numberedHistory([
    { type: 'subagent/descriptor', data: { parentSessionId: 'p1' } },
    ...first,
    ...aborted,
    ...third.slice(0, -1), {
      type: 'system/message', data: { turn: 3, step: 1, message: { content: [{ type: 'text', text: 'updated system' }] } },
      surfaceOp: { op: 'replace', startSeq: 4, endSeq: 4 }, sourceEventSeqs: [4],
    }, queued, third.at(-1),
  ])
  const throughSeq = events.at(-1).seq
  const next = completedRound(4, 'later question', 'later answer')
  const h = await createHarness([baseChat()], {
    childEvents: numberedHistory([...events, ...next.slice(0, 3)]),
    childOffline: true,
    resumeError: true,
    alternateWorkspace: true,
    workspaceMembers: ['p1'],
  })
  try {
    const preview = await h.call('promotePreview', { sidechatId: 's1' })
    assert.deepEqual(preview.snapshot, { throughSeq, completedTurns: 2 })
    assert.equal(preview.workspaceId, 'w1')
    h.events.set('c1', numberedHistory([...events, ...next]))
    assert.deepEqual(preview.workspaces.map(w => w.id), ['w1'])
    const request = { sidechatId: 's1', workspaceId: 'w1', throughSeq }
    await assert.rejects(h.call('promote', { ...request, workspaceId: 'w2' }), /来源工作区/)
    h.workspaces[1].sessionIds.push('p1')
    assert.equal((await h.call('promotePreview', request)).status, 'not-ready')
    await assert.rejects(h.call('promote', request), /来源工作区/)
    h.workspaces[0].sessionIds.length = 0
    await assert.rejects(h.call('promote', request), /来源工作区/)
    h.workspaces[1].sessionIds.length = 0
    assert.equal((await h.call('promotePreview', request)).status, 'not-ready')
    await assert.rejects(h.call('promote', request), /来源工作区/)
    assert.equal(h.calls.createRoot, 0)
    assert.equal(h.calls.attach, 0)
    h.workspaces[0].sessionIds.push('p1')
    const [saved, same] = await Promise.all([h.call('promote', request), h.call('promote', request)])
    assert.deepEqual(same, saved)
    assert.deepEqual(saved.snapshot, preview.snapshot)
    assert.equal(saved.workspaceId, 'w1')
    assert.equal(saved.workspaceName, '来源工作区')
    assert.equal(h.calls.createRoot, 1)
    assert.equal(h.calls.attach, 1)
    assert.deepEqual(h.calls.resumes, [], 'reading a cold child must not resume it')
    const [{ sessionId, inheritedEventCount, seed }] = h.calls.roots
    assert.deepEqual(seed.map(event => event.seq), seed.map((_, index) => index))
    assert.deepEqual(seed.at(-1), {
      type: 'session/end-seed', seq: inheritedEventCount, time: events.at(-1).time, data: { inherited: true },
    })
    assert.deepEqual(seed.filter(event => event.type === 'turn/end').map(event => event.data.turn), [1, 3])
    assert.deepEqual(seed.filter(event => event.type === 'user/message').map(event => event.data.content[0].text), ['q1', 'q3'])
    assert.deepEqual(seed.filter(event => event.type === 'assistant/message').map(event => event.data.message.content[0].text), ['a1', 'a3'])
    const system = seed.filter(event => event.type === 'system/message')
    assert.deepEqual(system[1].surfaceOp, { op: 'replace', startSeq: system[0].seq, endSeq: system[0].seq })
    assert.deepEqual(system[1].sourceEventSeqs, [system[0].seq])
    assert.ok(!seed.some(event => ['subagent/descriptor', 'agent/inbox/spliced'].includes(event.type)))
    assert.equal((await h.call('followup', followupRequest)).status, 'accepted')
    assert.equal(h.calls.continuations.at(-1).childSessionId, 'c1')
    assert.deepEqual(h.events.get(sessionId), seed, 'original child followups leave the saved root unchanged')
    assert.deepEqual(await h.call('promote', {
      sidechatId: 's1', workspaceId: 'w1', throughSeq: h.events.get('c1').findLast(event => event.type === 'turn/end').seq,
    }), saved)
    assert.deepEqual(await h.call('promotePreview', request), { status: 'saved', workspaces: [], ...saved })
    await assert.rejects(h.call('abandon', request), /来源打开原侧聊/)
  } finally { await h.cleanup() }
})

test('save recovers a lost attach receipt without creating or attaching again', async () => {
  const childEvents = numberedHistory(completedRound(1, 'q1', 'a1'))
  const h = await createHarness([baseChat()], { workspaceMembers: ['p1'], childEvents, alternateWorkspace: true })
  try {
    const request = { sidechatId: 's1', workspaceId: 'w1', throughSeq: childEvents.at(-1).seq }
    const workspace = h.workspaces[0]
    const attach = workspace.attachSession
    workspace.attachSession = async rootId => {
      const [{ phase, promotingRootId, promotingWorkspaceId, promotionSnapshot }] =
        JSON.parse(await readFile(join(h.indexDir, 'index.json'), 'utf8')).chats
      assert.deepEqual({ phase, promotingRootId, promotingWorkspaceId, promotionSnapshot }, {
        phase: 'attaching', promotingRootId: rootId, promotingWorkspaceId: 'w1',
        promotionSnapshot: { throughSeq: request.throughSeq, completedTurns: 1 },
      })
      await attach(rootId)
      throw new Error('attachment written before receipt was lost')
    }
    await assert.rejects(h.call('promote', request), /保存尚未确认/)
    const rootId = h.calls.roots[0].sessionId
    assert.deepEqual(workspace.sessionIds, ['p1', rootId])
    const pending = await h.call('promotePreview', request)
    assert.equal(pending.status, 'pending')
    assert.equal(pending.workspaceId, 'w1')
    assert.deepEqual(pending.snapshot, { throughSeq: request.throughSeq, completedTurns: 1 })
    await assert.rejects(h.call('retry', request), /原侧聊核对保存/)
    await assert.rejects(h.call('abandon', request), /来源打开原侧聊/)
    await assert.rejects(h.call('promote', { ...request, workspaceId: 'w2' }), /锁定原工作区/)
    await assert.rejects(h.call('promote', { ...request, throughSeq: request.throughSeq - 1 }), /锁定原快照/)
    const saved = await h.call('promote', request)
    assert.equal(saved.promotedSessionId, rootId)
    assert.equal(h.calls.createRoot, 1)
    assert.equal(h.calls.attach, 1)
    assert.deepEqual(h.calls.resumes, [], 'a receipt check does not resume the source, child, or root')
  } finally { await h.cleanup() }
})

test('first user message must exactly match the prompt, including whitespace', async () => {
  const h = await createHarness([
    baseChat({ status: 'creating', phase: 'activating' }),
  ], {
    childEvents: [{ type: 'user/message', data: { content: [{ type: 'text', text: 'q1\n' }] } }],
  })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    }))
    assert.equal(h.calls.activation, 0, 'extra newline must not be adopted')
  } finally { await h.cleanup() }
})

test('selected file paths remain in the exact first prompt and out of the visible title', async () => {
  const h = await createHarness([])
  try {
    const question = '请看这里，侧聊是问题原文的一部分'
    const request = { sidechatId: 'file-reference', sourceSessionId: 'p1', question,
      fileReferences: ['D:\\Synthetic\\one.txt', 'D:\\Synthetic\\image sample.png'] }
    const created = await h.call('create', request)
    assert.equal(created.title, question)
    assert.deepEqual(h.calls.prompts.at(-1).prompt, [{
      type: 'text', text: question + '\n\n@D:\\Synthetic\\one.txt @"D:\\Synthetic\\image sample.png"',
    }])
    assert.equal((await h.call('create', request)).childId, created.childId)
    await assert.rejects(h.call('create', { ...request, fileReferences: [] }), /另一条问题/)
    await assert.rejects(h.call('create', { ...request, fileReferences: ['relative.png'] }), /引用路径不可用/)
    assert.equal(h.calls.activation, 1)
    assert.equal(h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('offline delivery stays not-sent until an explicit retry after reconnect', async () => {
  const h = await createHarness([baseChat()], { sourceOffline: true })
  try {
    await assert.rejects(h.call('deliver', { ...deliveryRequest, targetSessionId: 'p2' }), /无法确认/)
    const result = await h.call('deliver', deliveryRequest)
    assert.equal(result.status, 'not-sent')
    assert.equal(result.targetSessionId, 'p1')
    assert.match(result.message, /离线/)
    h.openSource()
    assert.deepEqual(await h.call('deliveryStatus', deliveryCheck), result)
    assert.equal(h.calls.followup.length, 0)
    assert.equal((await h.call('deliver', deliveryRequest)).status, 'queued')
    assert.equal(h.calls.followup.length, 1)
    assert.deepEqual(h.calls.followup[0], {
      id: 'd1', role: 'user',
      content: [{ type: 'text', text: '【侧边聊天回传】\ndone' }],
      source: { kind: 'user', rpcId: 'd1' },
    })
  } finally { await h.cleanup() }
})

test('an in-flight dispatch, repeated clicks, and state checks share one ordered delivery', async () => {
  const h = await createHarness([baseChat()], { deliveryQueue: true })
  try {
    await h.call('list', {})
    const [first, checked, second, alternate] = await Promise.all([
      h.call('deliver', deliveryRequest),
      h.call('deliveryStatus', deliveryCheck),
      h.call('deliver', deliveryRequest),
      h.call('deliver', { ...deliveryRequest, messageId: 'duplicate-id' }),
    ])
    assert.equal(first.status, 'queued')
    assert.deepEqual(checked, first, 'status lookup cannot race the durable write and report not-sent')
    assert.deepEqual(second, first)
    assert.deepEqual(alternate, first)
    assert.equal(h.calls.followup.length, 1)
  } finally { await h.cleanup() }
})

test('only a matching target transcript event proves received and allows explicit same-text re-send', async () => {
  const h = await createHarness([baseChat()], { deliveryQueue: true })
  try {
    await h.call('deliver', deliveryRequest)
    const first = h.calls.followup[0]
    assert.equal((await h.call('deliveryStatus', deliveryCheck)).status, 'queued')
    const history = h.events.get('p1')
    history.push({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1 } })
    history.push({ type: 'user/message', data: { ...first, content: [{ type: 'text', text: 'same id only' }] } })
    h.events.set('p2', [{ type: 'user/message', data: first }])
    assert.equal((await h.call('deliveryStatus', deliveryCheck)).status, 'unknown')
    assert.equal((await h.call('deliver', { ...deliveryRequest, messageId: 'retry-unknown' })).messageId, 'd1')
    assert.equal(h.calls.followup.length, 1)
    history.push({ type: 'user/message', data: { ...first, content: [{ type: 'text', text: '【侧聊回传】\ndone' }] } })
    assert.equal((await h.call('deliveryStatus', deliveryCheck)).status, 'received', 'acknowledges the previous release prefix')
    assert.equal((await h.call('deliver', deliveryRequest)).status, 'received')
    assert.equal((await h.call('deliver', { ...deliveryRequest, messageId: 'explicit-new' })).status, 'queued')
    assert.equal(h.calls.followup.length, 2)
  } finally { await h.cleanup() }
})

test('uncertain native dispatch stays read-only after Host restart', async () => {
  let persisted
  let message
  const before = await createHarness([baseChat()], { deliveryUnknown: true })
  try {
    assert.equal((await before.call('deliver', deliveryRequest)).status, 'unknown')
    message = before.calls.followup[0]
    persisted = JSON.parse(await readFile(join(before.indexDir, 'index.json'), 'utf8')).chats
    assert.equal(persisted[0].deliveries[0].status, 'dispatching')
  } finally { await before.cleanup() }
  const after = await createHarness(persisted, {
    events: { p1: [{ type: 'user/message', data: message }] },
    inheritedEventCounts: { p1: 1 },
  })
  try {
    assert.equal((await after.call('deliveryStatus', deliveryCheck)).status, 'unknown', 'inherited receipt does not count')
    assert.equal((await after.call('deliver', { ...deliveryRequest, messageId: 'retry-new-id' })).status, 'unknown')
    assert.equal(after.calls.followup.length, 0)
    after.events.get('p1').push({ type: 'user/message', data: message })
    assert.equal((await after.call('deliveryStatus', deliveryCheck)).status, 'received')
    assert.equal(after.calls.followup.length, 0)
  } finally { await after.cleanup() }
})

test('prompt is found after memory/system user messages', async () => {
  const h = await createHarness([
    baseChat({ status: 'creating', phase: 'activating', messageId: 'm1' }),
  ], {
    childEvents: [
      { type: 'user/message', data: { content: [{ type: 'text', text: 'memory injection' }] } },
      { type: 'user/message', data: { id: 'm1', content: [{ type: 'text', text: 'q1' }] } },
    ],
  })
  try {
    await h.call('list', {})
    const created = await h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    })
    assert.equal(created.childId, 'c1')
    assert.equal(h.calls.activation, 0, 'adoption must not create a second child')
  } finally { await h.cleanup() }
})

test('activation message ID takes precedence over a later identical message', async () => {
  const h = await createHarness([
    baseChat({ status: 'creating', phase: 'activating', messageId: 'm1' }),
  ], {
    childEvents: [
      { type: 'user/message', data: { id: 'other', content: [{ type: 'text', text: 'q1' }] } },
    ],
  })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    }))
    assert.equal(h.calls.activation, 0, 'message ID mismatch must not adopt')
  } finally { await h.cleanup() }
})

test('legacy child without prompt can be saved by activation message ID', async () => {
  const h = await createHarness([
    baseChat({
      status: 'child',
      question: undefined,
      prompt: undefined,
      messageId: 'm1',
    }),
  ], {
    workspaceMembers: ['p1'], childEvents: numberedHistory(completedRound(1, 'legacy prompt', 'legacy answer')),
  })
  try {
    const preview = await h.call('promotePreview', { sidechatId: 's1' })
    assert.equal(preview.status, 'ready')
    const result = await h.call('promote', { sidechatId: 's1', workspaceId: 'w1', throughSeq: preview.snapshot.throughSeq })
    assert.equal(typeof result.promotedSessionId, 'string')
    assert.equal(h.calls.createRoot, 1)
  } finally { await h.cleanup() }
})

test('activating without activation ID does not fall back to a later identical prompt', async () => {
  const h = await createHarness([
    baseChat({ status: 'creating', phase: 'activating', messageId: undefined }),
  ], {
    childEvents: [{ type: 'user/message', data: { content: [{ type: 'text', text: 'q1' }] } }],
  })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('create', {
      sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', title: '侧边聊天 1', mode: 'recent',
    }))
    assert.equal(h.calls.activation, 0, 'no activation ID means no prompt fallback')
  } finally { await h.cleanup() }
})

test('invalid Workspace directory is rejected before creating a root', async () => {
  const h = await createHarness([
    baseChat(),
  ], {
    workspaceMembers: ['p1'], workspaceMissing: true,
    childEvents: numberedHistory(completedRound(1, 'q1', 'a1')),
  })
  try {
    const preview = await h.call('promotePreview', { sidechatId: 's1' })
    assert.equal(preview.workspaces[0].available, false)
    await assert.rejects(h.call('promote', {
      sidechatId: 's1', workspaceId: 'w1', throughSeq: preview.snapshot.throughSeq,
    }), /工作区不可用.*侧聊记录会保留/)
    assert.equal(h.calls.createRoot, 0)
    assert.equal(h.calls.attach, 0)
  } finally { await h.cleanup() }
})

test('invalid records do not block list', async () => {
  const h = await createHarness([null, baseChat()])
  try {
    const list = await h.call('list', {})
    assert.equal(list.chats.length, 1)
  } finally { await h.cleanup() }
})

test('a hanging startup read does not block list', async () => {
  const h = await createHarness([
    baseChat({ status: 'creating', phase: 'activating' }),
  ], { readHang: 'c1' })
  try {
    const started = Date.now()
    const list = await Promise.race([
      h.call('list', {}),
      sleep(2000).then(() => { throw new Error('list blocked by reconcile') }),
    ])
    assert.equal(list.chats.length, 1)
    assert.ok(Date.now() - started < 2000)
  } finally { await h.cleanup() }
})

test('sidechat keeps the draft turn and explicit quote in a child-only first-turn reference', async () => {
  const text = value => ({ type: 'text', text: value })
  const user = (seq, kind, value) => ({
    seq, type: 'user/message', surfaceOp: 'append', data: { source: { kind }, content: [text(value)] },
  })
  const assistant = (seq, turn, content, extra = {}) => ({
    seq, type: 'assistant/message', surfaceOp: 'append', data: { turn, message: { content }, ...extra },
  })
  const boundary = (seq, type, turn) => ({ seq, type, data: { turn, reason: { kind: 'completed' } } })
  const sourceEvents = [
    boundary(0, 'turn/start', 1),
    user(1, 'runtime-context', 'PRIVATE_RUNTIME'),
    user(2, 'injection', 'PRIVATE_AGENTS'),
    user(3, 'user', 'VISIBLE_OLD_REQUEST'),
    assistant(4, 1, [text('VISIBLE_INTERMEDIATE_STEP')]),
    assistant(5, 1, [text('VISIBLE_FINAL_REPLY'), { type: 'thinking', text: 'PRIVATE_REASONING' }]),
    { ...user(6, 'user', 'PRIVATE_REPLACEMENT'), surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 } },
    assistant(7, 1, [text('PRIVATE_INTERRUPTED')], { interrupted: true }),
    boundary(8, 'turn/end', 1),
    boundary(9, 'turn/start', 2),
    user(10, 'user', 'VISIBLE_NEW_REQUEST'),
  ]
  const activation = Promise.withResolvers()
  const h = await createHarness([], { events: { p1: sourceEvents }, activationResult: activation.promise })
  try {
    const anchor = await h.call('contextAnchor', { sourceSessionId: 'p1' })
    assert.deepEqual(anchor, { throughSeq: 8 })
    sourceEvents.push(assistant(11, 2, [text('VISIBLE_NEW_REPLY')]), boundary(12, 'turn/end', 2))
    const created = await h.call('create', {
      ...anchor, sidechatId: 's1', sourceSessionId: 'p1', question: '  用户首问  ', quote: 'EXPLICIT_QUOTE {{literal}}', title: '旧编号',
    })
    assert.equal(created.title, '用户首问')
    assert.equal(created.live, true)
    const [sent] = h.calls.prompts
    assert.deepEqual(sent.prompt, [text('用户首问')])
    assert.match(sent.context, /VISIBLE_OLD_REQUEST/)
    assert.match(sent.context, /VISIBLE_FINAL_REPLY/)
    assert.match(sent.context, /EXPLICIT_QUOTE \{\{literal\}\}/)
    assert.doesNotMatch(sent.context, /PRIVATE_|VISIBLE_NEW_|VISIBLE_INTERMEDIATE/)
    assert.equal(sent.sourceContext, '')
    assert.equal(sent.otherContext, '')
    const { chats: [saved] } = await h.call('list', {})
    assert.equal(saved.prompt, '用户首问')
    assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_|EXPLICIT_QUOTE|VISIBLE_OLD_REQUEST/)
    assert.equal(h.contextFor(created.childId), sent.context)
    h.endTurn(created.childId)
    assert.equal(h.contextFor(created.childId), '')
  } finally {
    activation.resolve()
    await h.cleanup()
  }
})

test('sidechat titles keep whole graphemes when created and reopened', async () => {
  const exact = '汉'.repeat(60)
  const end = '汉'.repeat(59)
  const joinerEnd = '汉'.repeat(57)
  const fullFlag = '汉'.repeat(56) + '🇨🇳'
  const cases = [
    ['  简短提问  ', '简短提问'],
    ['  含有\n  空白  ', '含有 空白'],
    [exact + '超出', exact],
    [end + '🙂超出', end],
    [joinerEnd + '👩‍💻超出', joinerEnd],
    [end + 'e\u0301超出', end],
    [joinerEnd + '🇨🇳超出', joinerEnd],
    [fullFlag + '超出', fullFlag],
    ['e' + '\u0301'.repeat(60) + '超出', '侧边聊天'],
  ]
  const orphan = String.fromCharCode(0xd83d)
  const legacy = [
    baseChat({ sidechatId: 'legacy-full', childId: 'legacy-full-child', title: end + orphan, question: end + '🙂超出' }),
    baseChat({ sidechatId: 'legacy-title', childId: 'legacy-title-child', title: end + orphan, question: undefined }),
  ]
  const before = await createHarness(legacy)
  const created = []
  let persisted
  try {
    for (const [index, [question, expected]] of cases.entries()) {
      const id = 'title-case-' + index
      const child = await before.call('create', { sidechatId: id, sourceSessionId: 'p1', question, mode: 'none' })
      assert.equal(child.title, expected)
      assert.equal(before.calls.prompts.at(-1).prompt[0].text, question.trim())
      created.push({ id, childId: child.childId, expected })
    }
    persisted = JSON.parse(await readFile(join(before.indexDir, 'index.json'), 'utf8')).chats
    const titles = new Map(persisted.map(chat => [chat.sidechatId, chat.title]))
    for (const row of created) assert.equal(titles.get(row.id), row.expected)
    assert.equal(titles.get('legacy-full'), end + orphan)
    assert.equal(titles.get('legacy-title'), end + orphan)
  } finally { await before.cleanup() }

  const after = await createHarness(persisted)
  try {
    const { chats } = await after.call('listSource', { sourceSessionId: 'p1' })
    const titles = new Map(chats.map(chat => [chat.sidechatId, chat.title]))
    const rows = [...created, ...legacy.map(chat => ({ id: chat.sidechatId, childId: chat.childId, expected: end }))]
    for (const row of rows) {
      assert.equal(titles.get(row.id), row.expected)
      const reopened = await after.call('resolveSource', { sessionId: row.childId })
      assert.equal(reopened.sidechatId, row.id)
      assert.equal(reopened.title, row.expected)
    }
  } finally { await after.cleanup() }
})

test('null anchor stays empty, legacy unanchored calls use the latest completed turn', async () => {
  const events = []
  const h = await createHarness([], { events: { p1: events } })
  try {
    const anchor = await h.call('contextAnchor', { sourceSessionId: 'p1' })
    assert.deepEqual(anchor, { throughSeq: null })
    events.push(
      { type: 'turn/start', seq: 0, data: { turn: 1 } },
      { type: 'user/message', seq: 1, surfaceOp: 'append', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'AFTER_OPEN' }] } },
      { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } },
    )
    const input = { sourceSessionId: 'p1', question: 'q' }
    await h.call('create', { ...input, ...anchor })
    assert.equal(h.calls.prompts[0].context, '')
    await h.call('create', input)
    assert.match(h.calls.prompts[1].context, /AFTER_OPEN/)
    await assert.rejects(h.call('create', { ...input, throughSeq: 1 }), /轮次已不可用/)
    await assert.rejects(h.call('create', { ...input, throughSeq: '2' }), /上下文位置无效/)
    assert.equal(h.calls.activation, 2)
  } finally { await h.cleanup() }
})

test('source list and resolution project compatible metadata without old prompt bodies', async () => {
  const h = await createHarness([
    baseChat({ title: '旧编号', question: '用户的首问', prompt: 'PRIVATE_LEGACY_CONTEXT' }),
    baseChat({ sidechatId: 'other', childId: 'c2', parentSessionId: 'p2' }),
    baseChat({ sidechatId: 'saved', childId: 'c3', status: 'promoted', question: undefined, title: '原有标题' }),
    baseChat({ sidechatId: 'discarded', childId: 'c4', status: 'abandoned' }),
  ])
  try {
    const { chats } = await h.call('listSource', { sourceSessionId: 'p1' })
    assert.deepEqual(chats.map(chat => [chat.sidechatId, chat.title, chat.live]), [
      ['s1', '用户的首问', true], ['saved', '原有标题', false],
    ])
    assert.doesNotMatch(JSON.stringify(chats), /PRIVATE_LEGACY_CONTEXT|"prompt"|"question"/)
    assert.deepEqual(await h.call('resolveSource', { sessionId: 'c3' }), {
      sourceSessionId: 'p1', sidechatId: 'saved', title: '原有标题', live: false,
    })
    assert.deepEqual(await h.call('resolveSource', { sessionId: 'p1' }), { sourceSessionId: 'p1', live: true })
    await assert.rejects(h.call('create', { sidechatId: 's1', sourceSessionId: 'p2', question: '用户的首问' }), /另一来源会话/)
    assert.equal(h.calls.activation, 0)
  } finally { await h.cleanup() }
})

const lifecycleRequest = { sidechatId: 's1', sourceSessionId: 'p1', childId: 'c1' }
const confirmedEnd = { ...lifecycleRequest, confirm: true }
const nativeActivation = { kind: 'local', childId: 'c1', ancestors: ['p1'], delivery: 'caller' }
const activeNativeHistory = () => numberedHistory([
  ...completedRound(1, 'q1', 'a1'),
  { type: 'turn/start', data: { turn: 2 } },
  { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [{ id: 'queued-turn' }] } },
  { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [{ id: 'queued-step' }] } },
])

test('lost native first-question receipt recovers from source catalog and original inbox without creating or resending', async () => {
  const h = await createHarness([], { activationReceiptLost: true })
  const create = { sidechatId: 's1', sourceSessionId: 'p1', question: 'q1', mode: 'none' }
  try {
    await assert.rejects(h.call('create', create), /创建未确认/)
    const pending = (await h.call('list', {})).chats[0]
    assert.equal(pending.phase, 'activating')
    const parentCatalog = h.events.get('p1')[0].data
    parentCatalog.childCreatedAt += 1
    assert.equal((await h.call('retry', { sidechatId: 's1' })).chat.status, 'creating')
    parentCatalog.childCreatedAt -= 1
    const childHistory = h.events.get(pending.childId)
    const admission = childHistory.pop()
    h.append(pending.childId, 'turn/start', { turn: 1 })
    h.append(pending.childId, admission.type, admission.data)
    assert.equal((await h.call('retry', { sidechatId: 's1' })).chat.status, 'creating',
      'matching text admitted after turn/start cannot stand for the first question')
    childHistory.splice(1, 2, admission)
    const { chat } = await h.call('retry', { sidechatId: 's1' })
    assert.equal(chat.status, 'child')
    assert.equal(chat.childId, pending.childId)
    assert.equal(chat.activationMessageId, 'm1')
    assert.equal((await h.call('create', create)).messageId, 'm1')
    assert.equal(h.calls.activation, 1)
    assert.equal(h.calls.continuations.length + h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('confirmed idle end and concurrent repeat preserve the child, including requests from an obsolete delete client', async () => {
  const history = numberedHistory(completedRound(1, 'q1', 'a1'))
  const h = await createHarness([baseChat()], { nativeLifecycle: true, childEvents: history })
  try {
    const before = structuredClone(history)
    await assert.rejects(h.call('endSidechat', lifecycleRequest), /需要确认/)
    await assert.rejects(h.call('endSidechat', { ...confirmedEnd, sourceSessionId: 'p2' }), /拒绝操作/)
    await assert.rejects(h.call('endSidechat', { ...confirmedEnd, childId: 'c2' }), /拒绝操作/)
    assert.deepEqual(h.calls.archive, [])
    const [first, repeat] = await Promise.all([h.call('endSidechat', confirmedEnd), h.call('endSidechat', confirmedEnd)])
    assert.equal(first.lifecycle, 'archived')
    assert.deepEqual(repeat, first)
    assert.equal('canDelete' in first, false)
    assert.deepEqual(h.calls.archive, ['c1'])
    assert.deepEqual(h.calls.cancel, [])
    assert.equal((await h.call('listSource', { sourceSessionId: 'p1' })).chats[0].lifecycle, 'archived')
    await assert.rejects(h.call('deleteSidechat', confirmedEnd), /不支持该侧聊操作.*记录会保留/)
    assert.deepEqual(history, before)
    assert.deepEqual(h.archived, ['c1'])
    const restored = await h.call('restoreSidechat', lifecycleRequest)
    assert.equal(restored.childId, 'c1')
    assert.equal(restored.lifecycle, 'active')
    assert.deepEqual(h.calls.restore, ['c1'])
    assert.deepEqual(h.archived, [])
  } finally { await h.cleanup() }
})

test('private Host diagnostics and legacy notes do not cross the user-facing response boundary', async () => {
  const diagnostic = 'QA_PRIVATE_DIAGNOSTIC: EACCES on a synthetic host path'
  const pendingFollowup = {
    requestId: followupRequest.requestId,
    digest: createHash('sha256').update(followupRequest.question).digest('hex'),
    refusal: diagnostic,
  }
  const h = await createHarness([
    baseChat({ lifecycle: 'ending', lifecycleReason: diagnostic, followups: [pendingFollowup],
      deliveries: [{ messageId: deliveryRequest.messageId, status: 'not-sent', message: diagnostic }] }),
    baseChat({ sidechatId: 's2', childId: 'c2', status: 'promoting', error: diagnostic }),
  ], { beforeRead: id => { if (id === 'p1') throw new Error(diagnostic) } })
  try {
    const error = await h.rawCall('contextAnchor', { sourceSessionId: 'p1' })
    assert.equal(error.ok, false)
    assert.equal(error.error.code, 'sidechat/request-failed')
    assert.match(error.error.message, /重新打开来源会话/)
    assert.match(h.calls.warnings.at(-1), /QA_PRIVATE_DIAGNOSTIC/)
    const [lifecycle, promotion, delivery, followup, list] = await Promise.all([
      h.call('lifecycleState', lifecycleRequest),
      h.call('promotePreview', { sidechatId: 's2' }),
      h.call('deliveryStatus', deliveryRequest),
      h.call('followup', { ...followupRequest, checkOnly: true }),
      h.call('list', {}),
    ])
    assert.match(lifecycle.lifecycleReason, /记录会保留.*核对状态/)
    assert.match(promotion.message, /原保存记录已保留.*核对保存结果/)
    assert.equal(delivery.status, 'not-sent')
    assert.match(delivery.message, /内容已保留.*可以重试/)
    assert.equal(followup.status, 'not-submitted')
    assert.match(followup.message, /问题已保留.*可以重新发送/)
    assert.doesNotMatch(JSON.stringify([error, lifecycle, promotion, delivery, followup, list]), /QA_PRIVATE_DIAGNOSTIC/)
    const disk = JSON.parse(await readFile(join(h.indexDir, 'index.json'), 'utf8'))
    assert.equal(disk.chats[0].lifecycleReason, diagnostic, 'read-only checks leave persisted history untouched')
  } finally { await h.cleanup() }
})

test('confirmed end rejects native inbox admission during identity lookup and releases the guard if lookup fails', async () => {
  let blockChildRead
  const other = baseChat({ sidechatId: 's2', childId: 'c2', parentSessionId: 'p2' })
  const h = await createHarness([baseChat(), other], {
    nativeLifecycle: true,
    childEvents: numberedHistory(completedRound(1, 'q1', 'a1')),
    beforeRead: id => id === 'c1' ? blockChildRead?.() : undefined,
  })
  try {
    await h.call('lifecycleState', lifecycleRequest)
    const otherActivation = { ...nativeActivation, childId: 'c2', ancestors: ['p2'] }
    for (const fail of [true, false]) {
      let begin
      let release
      const entered = new Promise(resolve => { begin = resolve })
      const response = new Promise(resolve => { release = resolve })
      blockChildRead = async () => {
        blockChildRead = undefined
        begin()
        await response
        if (fail) throw new Error('identity unavailable')
      }
      const ending = h.call('endSidechat', confirmedEnd)
      const finished = fail ? assert.rejects(ending, /尚未确认结束并归档.*记录会保留/) : ending
      try {
        await entered
        const { chats } = await h.call('list', {})
        assert.equal(chats[0].lifecycle, undefined, 'durable ending has not yet started')
        const admissions = h.calls.nativeAdmission.length
        assert.throws(() => h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), /正在停止、结束/)
        assert.throws(() => h.manager.materialize({ kind: 'local', childId: 'c1', ancestors: ['p1'] }), /正在停止、结束/)
        assert.equal(h.calls.nativeAdmission.length, admissions)
        assert.equal(h.manager.submitAdmitted(otherActivation, [], {}, { id: 'p2' }), 'native-receipt')
        assert.equal(h.calls.nativeAdmission.length, admissions + 1, 'unrelated source is unaffected')
      } finally {
        release()
      }
      const outcome = await finished
      if (fail) {
        assert.equal(h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), 'native-receipt')
        assert.deepEqual(h.calls.archive, [])
      } else {
        assert.equal(outcome.lifecycle, 'archived')
        assert.throws(() => h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), /归档/)
        assert.deepEqual(h.calls.archive, ['c1'])
      }
    }
  } finally { await h.cleanup() }
})

test('end aborts the live turn and discards both child inboxes while old native and plugin requests cannot enqueue', async () => {
  const history = activeNativeHistory()
  const h = await createHarness([baseChat()], { nativeLifecycle: true, childEvents: history, childStatus: 'running' })
  try {
    await h.call('lifecycleState', lifecycleRequest)
    assert.equal(h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), 'native-receipt')
    const [ended, stale] = await Promise.allSettled([
      h.call('endSidechat', confirmedEnd), h.call('followup', followupRequest),
    ])
    assert.equal(ended.status, 'fulfilled')
    assert.equal(ended.value.lifecycle, 'archived')
    assert.equal(stale.status, 'fulfilled')
    assert.equal(stale.value.status, 'not-submitted')
    assert.match(stale.value.message, /归档/)
    assert.throws(() => h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), /归档/)
    assert.throws(() => h.manager.materialize({ kind: 'local', childId: 'c1', ancestors: ['p1'] }), /归档/)
    assert.deepEqual(await h.preStep('c1'), { kind: 'reject' })
    await assert.rejects(h.call('deliver', deliveryRequest), /归档/)
    await assert.rejects(h.call('promote', { ...lifecycleRequest, workspaceId: 'w1' }), /归档/)
    const last = history.slice(-3).map(event => event.data)
    assert.deepEqual(last, [
      { target: 'next-turn', start: 0, removedCount: 1, inserted: [] },
      { target: 'next-step', start: 0, removedCount: 1, inserted: [] },
      { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } },
    ])
    assert.equal(history[3].data.message.content[0].text, 'a1')
    assert.equal(h.calls.nativeAdmission.length, 1)
    assert.equal(h.calls.continuations.length + h.calls.followup.length + h.calls.createRoot, 0)
  } finally { await h.cleanup() }
})

test('the stop target is bound to one turn and parked followups remain while a stale click cannot stop a successor', async () => {
  const history = activeNativeHistory()
  const h = await createHarness([baseChat()], { nativeLifecycle: true, childEvents: history, childStatus: 'running' })
  try {
    const before = await h.call('lifecycleState', lifecycleRequest)
    assert.equal(before.stopTurnSeq, 6)
    const request = { ...lifecycleRequest, turnSeq: before.stopTurnSeq }
    const stopped = await h.call('stopTurn', request)
    assert.equal(stopped.lifecycle, 'active')
    assert.match(stopped.lifecycleReason, /已停止本轮/)
    assert.deepEqual(h.calls.cancel, [{ cause: { kind: 'user' }, keepInbox: true }])
    assert.equal(history.filter(event => event.type === 'agent/inbox/spliced').length, 2)
    h.append('c1', 'turn/start', { turn: 3 })
    h.agent('c1').status = 'running'
    const stale = await h.call('stopTurn', request)
    assert.equal(stale.stopTurnSeq, 10)
    assert.equal(h.calls.cancel.length, 1)
    assert.equal(h.agent('c1').status, 'running')
    assert.equal(h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('cancellation refusal leaves the child ending and duplicate checks do not retry or archive', async () => {
  const history = activeNativeHistory()
  const h = await createHarness([baseChat()], {
    nativeLifecycle: true, childEvents: history, childStatus: 'running', cancelError: true,
  })
  try {
    const ending = await h.call('endSidechat', confirmedEnd)
    assert.equal(ending.lifecycle, 'ending')
    assert.match(ending.lifecycleReason, /尚未确认结束并归档.*记录会保留.*可核对状态/)
    assert.doesNotMatch(ending.lifecycleReason, /cancel rejected/)
    assert.match(h.calls.warnings.at(-1), /cancel rejected/)
    assert.equal((await h.call('lifecycleState', lifecycleRequest)).lifecycle, 'ending')
    assert.equal(h.calls.cancel.length, 1)
    assert.equal(h.calls.archive.length, 0)
    await assert.rejects(h.call('restoreSidechat', lifecycleRequest), /先确认/)
    assert.throws(() => h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), /归档/)
    assert.deepEqual(await h.preStep('c1'), { kind: 'reject' })
  } finally { await h.cleanup() }
})

test('cancel timeout stays ending until actual native termination and empty inbox evidence exists', async () => {
  const history = activeNativeHistory()
  const settings = { nativeLifecycle: true, childEvents: history, childStatus: 'running', holdCancel: true }
  const h = await createHarness([baseChat()], settings)
  try {
    const ending = await h.call('endSidechat', confirmedEnd)
    assert.equal(ending.lifecycle, 'ending')
    assert.match(ending.lifecycleReason, /尚未确认结束并归档.*记录会保留.*可核对状态/)
    assert.match(h.calls.warnings.at(-1), /超时/)
    assert.equal(h.calls.archive.length, 0)
    h.resolveIdle()
    assert.equal((await h.call('lifecycleState', lifecycleRequest)).lifecycle, 'ending')
    settings.holdCancel = false
    assert.equal((await h.call('endSidechat', confirmedEnd)).lifecycle, 'archived')
    assert.deepEqual(h.calls.archive, ['c1'])
    assert.equal(h.calls.cancel.length, 2)
    assert.equal(h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('lost native archive acknowledgement is recovered once, and archived cold records with open queues remain pending', async () => {
  const history = numberedHistory(completedRound(1, 'q1', 'a1'))
  const h = await createHarness([baseChat()], { nativeLifecycle: true, childEvents: history, archiveReceiptLost: true })
  let record
  try {
    assert.equal((await h.call('endSidechat', confirmedEnd)).lifecycle, 'archived')
    record = (await h.call('list', {})).chats[0]
    assert.deepEqual(h.calls.archive, ['c1'])
  } finally { await h.cleanup() }
  const cold = await createHarness([record, baseChat({ sidechatId: 'stale', childId: 'c2' })], {
    nativeLifecycle: true, childOffline: true, childEvents: history, archived: ['c1'],
  })
  try {
    assert.equal((await cold.call('lifecycleState', lifecycleRequest)).lifecycle, 'archived')
    assert.equal((await cold.call('restoreSidechat', lifecycleRequest)).childId, 'c1')
    assert.deepEqual(cold.calls.archive, [])
    assert.deepEqual(cold.calls.restore, ['c1'])
  } finally { await cold.cleanup() }
  const incomplete = await createHarness([baseChat({ lifecycle: 'ending' })], {
    nativeLifecycle: true, childOffline: true, childEvents: activeNativeHistory(), archived: ['c1'],
  })
  try {
    assert.equal((await incomplete.call('lifecycleState', lifecycleRequest)).lifecycle, 'ending')
    assert.equal((await incomplete.call('endSidechat', confirmedEnd)).lifecycle, 'ending')
    assert.deepEqual(incomplete.calls.archive, [])
    assert.deepEqual(incomplete.calls.restore, [])
  } finally { await incomplete.cleanup() }
})

test('archived or missing source keeps owned sidechat read-only and preserves snapshot and confirmed return receipts', async () => {
  const history = numberedHistory(completedRound(1, 'q1', 'a1'))
  const h = await createHarness([baseChat()], {
    workspaceMembers: ['p1'], nativeLifecycle: true, childEvents: history, deliveryQueue: true,
  })
  try {
    const preview = await h.call('promotePreview', lifecycleRequest)
    const saved = await h.call('promote', { ...lifecycleRequest, workspaceId: 'w1', throughSeq: preview.snapshot.throughSeq })
    await h.call('deliver', deliveryRequest)
    const message = h.calls.followup[0]
    h.events.get('p1').push({ type: 'user/message', data: message })
    h.archived.push('p1')
    assert.equal((await h.call('lifecycleState', lifecycleRequest)).sourceState, 'archived')
    assert.throws(() => h.manager.submitAdmitted(nativeActivation, [], {}, h.agent('p1')), /来源会话已归档/)
    assert.deepEqual(await h.preStep('c1'), { kind: 'reject' })
    assert.equal((await h.call('endSidechat', confirmedEnd)).lifecycle, 'archived')
    await assert.rejects(h.call('restoreSidechat', lifecycleRequest), /先恢复来源/)
    assert.equal((await h.call('deliveryStatus', deliveryCheck)).status, 'received')
    assert.equal((await h.call('promotePreview', lifecycleRequest)).promotedSessionId, saved.promotedSessionId)
    assert.equal(h.calls.followup.length, 1)
    assert.equal(h.calls.createRoot, 1)
    assert.equal(h.workspaces[0].sessionIds.includes(saved.promotedSessionId), true)
  } finally { await h.cleanup() }
  const orphan = await createHarness([baseChat({ lifecycle: 'archived' })], {
    nativeLifecycle: true, childOffline: true, childEvents: history, sourceOffline: true, sourceMissing: true, archived: ['c1'],
  })
  try {
    const state = await orphan.call('lifecycleState', lifecycleRequest)
    assert.equal(state.sourceState, 'missing')
    assert.equal(state.lifecycle, 'archived')
    await assert.rejects(orphan.call('restoreSidechat', lifecycleRequest), /先恢复来源/)
    assert.equal((await orphan.call('listSource', { sourceSessionId: 'p1' })).chats[0].childId, 'c1')
    assert.deepEqual(orphan.calls.restore, [])
  } finally { await orphan.cleanup() }
})

const cascadeContext = { sourceOffline: true, childOffline: true, sourceMissing: true, cascadePersistence: true }
const cascadeReceipt = (...removedSessionIds) => ({ version: 1, rootSessionId: removedSessionIds[0], removedSessionIds })

async function indexSnapshot(h) {
  const file = join(h.indexDir, 'index.json')
  const { ino, mtimeNs } = await stat(file, { bigint: true })
  return { content: await readFile(file, 'utf8'), ino, mtimeNs }
}

test('confirmed cascade prunes only its matching sidechat without touching the saved root, and replay does not write', async () => {
  const saved = baseChat({ status: 'promoted', promotedSessionId: 'saved-1', promotedWorkspaceId: 'w1' })
  const unrelated = baseChat({ sidechatId: 's2', parentSessionId: 'p1', childId: 'c2' })
  const history = numberedHistory(completedRound(1, 'saved question', 'saved answer'))
  const h = await createHarness([saved, unrelated], {
    ...cascadeContext, workspaceMembers: ['saved-1'], events: { p1: [], c1: [], 'saved-1': history },
  })
  try {
    assert.equal((await h.call('list')).chats.length, 2)
    h.events.delete('p1')
    h.events.delete('c1')
    await h.confirmCascade(cascadeReceipt('p1', 'c1'))
    assert.deepEqual((await h.call('list')).chats.map(row => row.sidechatId), ['s2'])
    const after = await indexSnapshot(h)
    assert.deepEqual(JSON.parse(after.content).chats, [unrelated])
    assert.deepEqual(h.events.get('saved-1'), history)
    assert.deepEqual(h.workspaces[0].sessionIds, ['saved-1'])
    assert.equal(h.calls.attach, 0)
    assert.equal(h.calls.createRoot, 0)
    await h.confirmCascade(cascadeReceipt('p1', 'c1'))
    assert.deepEqual(await indexSnapshot(h), after)
  } finally { await h.cleanup() }
})

test('archive states keep the index until an actual cascade removes both archived sessions', async () => {
  const h = await createHarness([baseChat({ lifecycle: 'archived' })], {
    ...cascadeContext, archived: ['p1', 'c1'], events: { p1: [], c1: [] },
  })
  try {
    const before = await indexSnapshot(h)
    assert.equal((await h.call('listSource', { sourceSessionId: 'p1' })).chats[0].sourceState, 'archived')
    assert.deepEqual(await indexSnapshot(h), before)
    await h.confirmCascade(cascadeReceipt('p1', 'c1'))
    assert.deepEqual(await indexSnapshot(h), before)
    h.events.delete('p1')
    h.events.delete('c1')
    h.archived.length = 0
    await h.confirmCascade(cascadeReceipt('p1', 'c1'))
    assert.deepEqual((await h.call('list')).chats, [])
  } finally { await h.cleanup() }
})

test('historical absence, invalid proof and client RPC leave an orphan sidechat row byte-identical', async () => {
  const h = await createHarness([baseChat()], cascadeContext)
  try {
    const before = await indexSnapshot(h)
    assert.equal((await h.call('listSource', { sourceSessionId: 'p1' })).chats[0].sourceState, 'missing')
    await h.confirmCascade({ ...cascadeReceipt('p1', 'c1'), version: 0 })
    const response = await h.rawCall('sidechat/cascade-delete-confirmed', cascadeReceipt('p1', 'c1'))
    assert.equal(response.ok, false)
    assert.deepEqual(await indexSnapshot(h), before)
  } finally { await h.cleanup() }
})

test('partial cascade receipts are not combined and an absent saved ID cannot replace child proof', async () => {
  const h = await createHarness([baseChat({
    status: 'promoted', promotedSessionId: 'saved-1', promotedWorkspaceId: 'w1',
  })], cascadeContext)
  try {
    await h.call('list')
    const before = await indexSnapshot(h)
    for (const receipt of [
      cascadeReceipt('p1'),
      cascadeReceipt('c1'),
      cascadeReceipt('p1', 'saved-1'),
    ]) {
      await h.confirmCascade(receipt)
      assert.deepEqual(await indexSnapshot(h), before)
    }
  } finally { await h.cleanup() }

  const existing = await createHarness([baseChat({
    status: 'promoted', promotedSessionId: 'saved-1', promotedWorkspaceId: 'w1',
  })], { ...cascadeContext, events: { p1: [], c1: [] } })
  try {
    await existing.call('list')
    const before = await indexSnapshot(existing)
    await existing.confirmCascade(cascadeReceipt('p1', 'saved-1'))
    assert.deepEqual(await indexSnapshot(existing), before)
  } finally { await existing.cleanup() }
})

test('a live or durable session, unreadable storage, query error or timeout retains the sidechat index', async () => {
  for (const [label, options, expectedPending] of [
    ['persistence unavailable', { cascadePersistence: false }],
    ['durable child', { cascadeStat: async id => id === 'c1' ? { header: { id } } : undefined }],
    ['live source agent', { sourceOffline: false }, true],
    ['live child session without an agent', { liveSessions: { c1: { id: 'c1' } } }, true],
    ['unreadable persistence', { cascadeStat: async () => { throw new Error('disk read failed') } }],
    ['unreadable query', { beforeRead: async () => { throw new Error('native read failed') } }],
    ['native query timeout', { readHang: 'c1' }],
  ]) {
    const h = await createHarness([baseChat()], { ...cascadeContext, ...options })
    try {
      await h.call('list')
      const before = await indexSnapshot(h)
      await h.confirmCascade(cascadeReceipt('p1', 'c1'))
      const after = await indexSnapshot(h)
      if (expectedPending) {
        assert.deepEqual(JSON.parse(after.content).chats, JSON.parse(before.content).chats, label)
        assert.equal(JSON.parse(after.content).pendingCascadeDeletes.length, 1, label)
        await h.confirmCascade(cascadeReceipt('p1', 'c1'))
        assert.deepEqual(await indexSnapshot(h), after, label)
      } else {
        assert.deepEqual(after, before, label)
      }
    } finally { await h.cleanup() }
  }
})

test('cold Host rechecks persisted receipt for the exact row and keeps unproven history', async () => {
  const known = baseChat({ status: 'promoted', promotedSessionId: 'saved-1', promotedWorkspaceId: 'w1' })
  const archived = baseChat({ sidechatId: 'archive', parentSessionId: 'p2', childId: 'c2', lifecycle: 'archived' })
  const unknown = baseChat({ sidechatId: 'unproven', parentSessionId: 'p3', childId: 'c3' })
  const live = await createHarness([known, archived, unknown], {
    ...cascadeContext, liveSessions: { c1: { id: 'c1' } }, archived: ['c2'],
  })
  let pendingCascadeDeletes
  try {
    await live.confirmCascade(cascadeReceipt('p1', 'c1'))
    const snapshot = JSON.parse((await indexSnapshot(live)).content)
    assert.deepEqual(snapshot.chats, [known, archived, unknown])
    pendingCascadeDeletes = snapshot.pendingCascadeDeletes
    assert.deepEqual(pendingCascadeDeletes, [{ rootSessionId: 'p1', sidechatId: 's1',
      parentSessionId: 'p1', childId: 'c1', createdAt: known.createdAt }])
  } finally { await live.cleanup() }

  pendingCascadeDeletes.push({ rootSessionId: 'p3', sidechatId: 'unproven', parentSessionId: 'p3',
    childId: 'different-child-id', createdAt: unknown.createdAt })
  const cold = await createHarness([known, archived, unknown], {
    ...cascadeContext, pendingCascadeDeletes, archived: ['c2'], workspaceMembers: ['saved-1'], events: { 'saved-1': [] },
  })
  try {
    for (let attempt = 0; attempt < 100 && (await cold.call('list')).chats.length !== 2; attempt++) await sleep(10)
    const snapshot = JSON.parse((await indexSnapshot(cold)).content)
    assert.deepEqual(snapshot.chats, [archived, unknown])
    assert.deepEqual(snapshot.pendingCascadeDeletes, [pendingCascadeDeletes[1]])
    assert.deepEqual(cold.workspaces[0].sessionIds, ['saved-1'])
    assert.equal(cold.events.has('saved-1'), true)
  } finally { await cold.cleanup() }
})

const documentUpload = { name: '附件.txt', data: Buffer.from('qa-document-bytes').toString('base64') }
const attachmentStore = {
  async admitEncodedFile({ name, data }) {
    return { name, attachmentId: 'sha256:' + createHash('sha256').update(data, 'base64').digest('hex') }
  },
  async admitPromptContent(content) { return content },
}

test('first attachment receipt requires the same stored object and never re-activates', async () => {
  const h = await createHarness([], { activationReceiptLost: true, attachments: attachmentStore })
  const input = { sidechatId: 'a1', sourceSessionId: 'p1', question: 'read', attachments: [documentUpload] }
  try {
    await assert.rejects(h.call('create', input), /创建未确认/)
    const pending = (await h.call('list', {})).chats[0]
    const block = h.events.get(pending.childId).at(-1).data.inserted[0].content[1]
    const ref = block.attachment.attachmentId
    block.attachment.attachmentId = 'other'
    assert.equal((await h.call('retry', input)).chat.status, 'creating')
    block.attachment.attachmentId = ref
    assert.equal((await h.call('retry', input)).chat.status, 'child')
    assert.equal((await h.call('create', input)).childId, pending.childId)
    await assert.rejects(h.call('create', { ...input, attachments: [] }), /另一条问题/)
    assert.equal(h.calls.activation, 1)
    assert.ok(!JSON.stringify(await h.call('list', {})).includes(documentUpload.data))
  } finally { await h.cleanup() }
})

test('attachment followup lost receipt checks without uploading again and rejects different bytes', async () => {
  const h = await createHarness([baseChat()], { dropFollowupReceipt: true, attachments: attachmentStore })
  try {
    const payload = { ...followupRequest, attachments: [documentUpload] }
    assert.equal((await h.call('followup', payload)).status, 'unknown')
    await assert.rejects(h.call('followup', { ...payload, attachments: [{ ...documentUpload, data: 'YWJj' }] }), /待核对/)
    assert.deepEqual(await h.call('followup', { ...followupRequest, checkOnly: true }), {
      status: 'accepted', messageId: 'followup-1',
    })
    assert.equal(h.calls.continuations.length, 1)
    assert.equal(h.calls.followup.length, 0)
  } finally { await h.cleanup() }
})

test('reject invalid file submissions, foreign references and unavailable services before child creation', async () => {
  const h = await createHarness([])
  const create = attachments => h.call('create', { sidechatId: 'a1', sourceSessionId: 'p1', question: 'read', attachments })
  try {
    for (const input of [[{ name: 'x', attachment: { attachmentId: 'foreign' } }],
      [{ ...documentUpload, name: '../x' }], [{ ...documentUpload, data: 'not base64' }], Array(9).fill(documentUpload)]) {
      await assert.rejects(create(input), /附件无效/)
    }
    assert.equal((await create([documentUpload])).status, 'not-submitted')
    assert.equal(h.calls.activation, 0)
    assert.deepEqual((await h.call('list', {})).chats, [])
  } finally { await h.cleanup() }
})

test('no declared vision support never submits a text-only substitute', async () => {
  const h = await createHarness([], { attachments: attachmentStore })
  try {
    const result = await h.call('create', { sidechatId: 'a1', sourceSessionId: 'p1', question: 'read',
      attachments: [{ name: 'a.png', mediaType: 'image/png', data: 'YWJj' }] })
    assert.equal(result.status, 'not-submitted')
    assert.match(result.message, /不支持图片/)
    assert.equal(h.calls.activation, 0)
  } finally { await h.cleanup() }
})

test('rc.1 activation receipt binds the exact relay, parent and file to the original inbox entry', async () => {
  const h = await createHarness([], { activationReceiptLost: true, attachments: attachmentStore })
  const input = { sidechatId: 'relay', sourceSessionId: 'p1', question: 'read', attachments: [documentUpload] }
  try {
    await assert.rejects(h.call('create', input), /创建未确认/)
    const pending = (await h.call('list', {})).chats[0]
    const msg = h.events.get(pending.childId).at(-1).data.inserted[0]
    const retry = () => h.call('retry', { sidechatId: input.sidechatId })
    msg.source = { kind: 'agent-message', form: 'relay', senderSessionId: 'other' }
    msg.content.unshift({ type: 'text', text: 'Agent lead sent a message: ' })
    assert.equal((await retry()).chat.status, 'creating')
    msg.source.senderSessionId = 'p1'
    msg.content[0].text = 'not the native envelope'
    assert.equal((await retry()).chat.status, 'creating')
    msg.content[0].text = 'Agent lead sent a message: '
    const attachment = msg.content.pop()
    assert.equal((await retry()).chat.status, 'creating')
    msg.content.push(attachment)
    assert.equal((await retry()).chat.activationMessageId, msg.id)
    assert.equal(h.calls.activation, 1)
  } finally { await h.cleanup() }
})

let failed = 0
for (const { name, fn } of tests) {
  try {
    await fn()
    console.log(`PASS ${name}`)
  } catch (error) {
    failed += 1
    console.error(`FAIL ${name}: ${error?.stack ?? error}`)
  }
}
if (failed > 0) process.exitCode = 1
