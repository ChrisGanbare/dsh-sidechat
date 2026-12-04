// Fault-injection checks for the A-practical Host guarantees.
// Run: node tests/fault-injection.mjs
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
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
  await writeFile(join(indexDir, 'index.json'), JSON.stringify({ version: 1, chats }, null, 2), 'utf8')
  const oldHome = process.env.DSH_HOME
  const oldProfile = process.env.DSH_PROFILE
  process.env.DSH_HOME = home
  process.env.DSH_PROFILE = profile

  const calls = { activation: 0, createRoot: 0, attach: 0, followup: [] }
  const cleanups = []
  const hangResolvers = []
  let rpcHandler
  const agents = new Map()
  const workspace = {
    id: 'w1',
    path: options.workspacePath ?? (options.workspaceMissing === true ? join(home, 'missing') : home),
    sessionIds: [],
    attachSession: async sessionId => {
      calls.attach += 1
      if (options.attachError) throw new Error('attach failed')
      if (!workspace.sessionIds.includes(sessionId)) workspace.sessionIds.push(sessionId)
    },
  }
  const parent = {
    session: { header: { cwd: null } },
    status: 'idle',
    followup: message => { calls.followup.push(message) },
  }
  agents.set('p1', parent)
  agents.set('c1', { session: {}, status: 'idle' })
  if (options.sourceOffline === true) agents.delete('p1')

  const events = new Map()
  if (options.childEvents !== undefined) events.set('c1', options.childEvents)
  for (const [id, value] of Object.entries(options.events ?? {})) events.set(id, value)
  const ctx = {
    get: name => (name === 'pluginPackages' ? undefined : undefined),
    logger: { info() {}, warn() {} },
    effect: fn => {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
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
      create: async ({ sessionId }) => {
        calls.createRoot += 1
        if (options.rootCreateError) throw new Error('root create failed')
        const agent = { session: {}, status: 'idle' }
        agents.set(sessionId, agent)
        return { agent, dispose: async () => {} }
      },
      resume: async ({ resumeSessionId }) => {
        if (options.resumeError) throw new Error('resume failed')
        const agent = agents.get(resumeSessionId) ?? { session: {}, status: 'idle' }
        agents.set(resumeSessionId, agent)
        return { agent, dispose: async () => {} }
      },
    },
    subagents: {
      startActivation: async ({ childId, prompt }) => {
        calls.activation += 1
        if (options.activationError) throw new Error('activation failed')
        events.set(childId, [{
          type: 'user/message',
          data: { content: [{ type: 'text', text: prompt.map(part => part.text).join('\n\n') }] },
        }])
        return { messageId: 'm1' }
      },
    },
    workspaceRegistry: {
      list: () => options.workspaces ?? [workspace],
      get: id => (id === workspace.id ? workspace : undefined),
      create: async () => { throw new Error('auto workspace create is forbidden') },
    },
    sessionQuery: {
      readSession: async sessionId => {
        if (options.readHang === sessionId) return new Promise(resolve => { hangResolvers.push(resolve) })
        if (sessionId === 'p1') return []
        if (events.has(sessionId)) return { events: events.get(sessionId) }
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
  return { call, cleanup, calls, indexDir }
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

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

test('duplicate offline delivery returns unknown without followup', async () => {
  const h = await createHarness([
    baseChat({ deliveries: [{ messageId: 'd1', status: 'queued' }] }),
  ])
  try {
    const result = await h.call('deliver', { sidechatId: 's1', text: 'done', messageId: 'd1' })
    assert.equal(result.status, 'unknown')
    assert.equal(h.calls.followup.length, 0, 'duplicate must not be enqueued again')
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
    const result = await h.call('promote', { sidechatId: 's1' })
    assert.equal(typeof result.promotedSessionId, 'string')
    assert.equal(h.calls.attach, 1)
    assert.equal(h.calls.createRoot, 0)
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

test('first delivery while source is offline returns unknown, not RPC error', async () => {
  const h = await createHarness([baseChat()], { sourceOffline: true })
  try {
    const result = await h.call('deliver', { sidechatId: 's1', text: 'done', messageId: 'd1' })
    assert.equal(result.status, 'unknown')
    assert.equal(h.calls.followup.length, 0)
    const again = await h.call('deliver', { sidechatId: 's1', text: 'done', messageId: 'd1' })
    assert.equal(again.status, 'unknown')
  } finally { await h.cleanup() }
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
    childEvents: [
      { type: 'user/message', data: { id: 'm1', content: [{ type: 'text', text: 'legacy prompt' }] } },
    ],
  })
  try {
    await h.call('list', {})
    const result = await h.call('promote', { sidechatId: 's1', workspaceId: 'w1' })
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
    workspaceMissing: true,
    childEvents: [{ type: 'user/message', data: { content: [{ type: 'text', text: 'q1' }] } }],
  })
  try {
    await h.call('list', {})
    await assert.rejects(h.call('promote', { sidechatId: 's1', workspaceId: 'w1' }))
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
