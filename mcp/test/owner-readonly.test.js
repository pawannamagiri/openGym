import { expect, test } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

test('owner-only bridge advertises read-only training tools and fails closed on account changes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-'))
  const users = (...users) => fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ users }))
  const owner = { id: 'own', admin: true, owner: true }
  const other = { ...owner, id: 'other' }
  const client = new Client({ name: 'test', version: '1' })
  const read = () => client.callTool({ name: 'list_routines', arguments: {} })
  try {
    users(owner, other)
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('../src/owner-readonly.js', import.meta.url))],
      env: { OPENGYM_DATA: dir },
    }))
    const { tools } = await client.listTools()
    expect(tools.length).toBeGreaterThan(5)
    expect(tools.every(t => t.annotations.readOnlyHint)).toBe(true)
    expect(tools.map(t => t.name)).not.toContain('get_measurements')
    expect(tools.map(t => t.name)).not.toContain('get_bodyweight')
    expect((await read()).isError).toBe(true)
    users(owner)
    const stateFile = path.join(dir, 'state-own.json')
    const write = name => fs.writeFileSync(stateFile, JSON.stringify({ routines: [{ id: 'r1', name, ex: [] }] }))
    write('Upper body')
    expect((await read()).content[0].text).toContain('Upper body')
    write('Leg day')
    expect((await read()).content[0].text).toContain('Leg day')
    users({ ...owner, disabled: true })
    expect((await read()).isError).toBe(true)
    users(other)
    expect((await read()).isError).toBe(true)
    users(owner)
    fs.writeFileSync(stateFile, 'BAD private')
    const result = await read()
    expect(result.isError).toBe(true)
    expect(result.content[0].text).not.toContain('private')
  } finally {
    await client.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}, 15000)
