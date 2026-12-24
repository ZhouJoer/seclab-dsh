/** A test worker that keeps its port open until the owner terminates it. */
import assert from 'node:assert/strict'
import { parentPort } from 'node:worker_threads'

assert(parentPort)
parentPort.ref()
parentPort.postMessage('ready')
