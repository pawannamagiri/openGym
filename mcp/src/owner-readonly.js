#!/usr/bin/env node
// A local stdio bridge for a personal training assistant on the same host.
// No paired credentials, HTTP listener, profile picker or write tools.
import fs from 'node:fs'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { buildServer } from './server.js'
import { withProfile } from './state.js'

const dir = process.env.OPENGYM_DATA
if (!dir || !path.isAbsolute(dir)) throw new Error('Set OPENGYM_DATA to an absolute path')
const scopes = { plans: 'view', workouts: 'view' }
let pinned = process.env.OPENGYM_UID || null

function profile() {
  // Never report file names, stored JSON, invite codes or parsing details to an assistant.
  let db
  try { db = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')) }
  catch { throw new Error('The openGym account database is unavailable') }
  const users = Array.isArray(db?.users) ? db.users : []
  const owner = pinned ? users.find(u => u?.id === pinned) : users.length === 1 ? users[0] : null
  if (!owner || owner.admin !== true || owner.owner !== true || owner.disabled ||
      typeof owner.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(owner.id)) {
    throw new Error('Create the first owner profile or explicitly configure its UID for a multi-user server')
  }
  pinned = owner.id
  let state = null
  try { state = JSON.parse(fs.readFileSync(path.join(dir, 'state-' + pinned + '.json'), 'utf8')) }
  catch (e) { if (e.code !== 'ENOENT') throw new Error('The openGym training log is unavailable') }
  return { user: { id: pinned, name: 'Owner' }, state, scopes }
}

const server = buildServer({ scopes, around: fn => withProfile(profile(), fn) })
await server.connect(new StdioServerTransport())
