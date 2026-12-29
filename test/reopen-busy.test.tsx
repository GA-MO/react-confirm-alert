import React, { StrictMode, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import 'react-confirm-alert/src/react-confirm-alert.css'
import { buttonByText, cleanupPage, loadV3, setupPage } from './v3'

let lib: any
let root: Root

beforeEach(async () => {
  setupPage()
  lib = await loadV3()
})
afterEach(() => {
  root.unmount()
  cleanupPage()
})

const settled = () => new Promise((r) => setTimeout(r, 50))
const frame = () => document.querySelector<HTMLElement>('[data-rca]')
const closed = () => vi.waitFor(() => expect(frame()).toBeNull())
const clickOutside = () => {
  frame()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  frame()!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

type Work = () => Promise<unknown>
type Render = (work: Work, open: boolean, onOpenChange: (open: boolean) => void) => React.ReactElement

const confirmDialog: Render = (work, open, onOpenChange) => (
  <lib.ConfirmDialog kind="confirm" title="Delete?" confirmLabel="Go" open={open} onOpenChange={onOpenChange} onConfirm={work} />
)
const layoutDialog: Render = (work, open, onOpenChange) => (
  <lib.Dialog open={open} onOpenChange={onOpenChange}>
    <lib.DialogLayout title="Delete?" actions={[{ label: 'Go', onClick: work }]} />
  </lib.Dialog>
)
const promptContent: Render = (work, open, onOpenChange) => (
  <lib.ConfirmDialog
    kind="prompt" title="Name" open={open} onOpenChange={onOpenChange} onSubmit={() => {}}
    content={<lib.DialogLayout actions={[{ label: 'Go', onClick: work }]} />}
  />
)
const dialogs: [string, Render][] = [
  ['ConfirmDialog', confirmDialog],
  ['DialogLayout in Dialog', layoutDialog],
  ['DialogLayout in the content of a prompt', promptContent]
]
const dismissals: [string, () => unknown][] = [
  ['Escape', () => userEvent.keyboard('{Escape}')],
  ['an outside click', clickOutside]
]
const cases = dialogs.flatMap(([name, render]) => dismissals.map(([how, dismiss]) => [how, name, render, dismiss] as const))

async function mount (render: Render, work: Work, strict = false) {
  let set!: (open: boolean) => void
  const onOpenChange = vi.fn((open: boolean) => set(open))
  function App () {
    const [open, setOpen] = useState(true)
    set = setOpen
    return render(work, open, onOpenChange)
  }
  root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  root.render(strict ? <StrictMode><App /></StrictMode> : <App />)
  await vi.waitFor(() => buttonByText('Go'))
  const setOpen = (open: boolean) => set(open)
  const reopen = async () => {
    setOpen(false)
    await closed()
    setOpen(true)
    await vi.waitFor(() => buttonByText('Go'))
  }
  return { onOpenChange, setOpen, reopen }
}

// Each call waits until the test ends it.
function jobs () {
  const ends: (() => void)[] = []
  const work = vi.fn(() => new Promise<void>((resolve) => { ends.push(resolve) }))
  return { work, end: (index: number) => ends[index]!() }
}

test.each(cases)('%s closes a reopened %s while the work of the last opening still runs', async (_how, _name, render, dismiss) => {
  const { work } = jobs()
  const { onOpenChange, reopen } = await mount(render, work)
  buttonByText('Go').click()
  await settled()
  await reopen()
  await dismiss()
  await closed()
  expect(onOpenChange.mock.calls).toEqual([[false]])
})

test.each(cases)('%s waits for the new work in a reopened %s after the old work ends', async (_how, _name, render, dismiss) => {
  const { work, end } = jobs()
  const { onOpenChange, reopen } = await mount(render, work)
  buttonByText('Go').click()
  await settled()
  await reopen()
  buttonByText('Go').click()
  await settled()
  end(0)
  await settled()
  await dismiss()
  buttonByText('Go').click()
  await settled()
  expect(work).toHaveBeenCalledTimes(2)
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(frame()!.hasAttribute('data-busy')).toBe(true)
  end(1)
  await settled()
  if (frame()) await dismiss()
  await closed()
})

test('Escape closes a reopened dialog whose handler closed the last opening at once and kept working', async () => {
  const { onOpenChange, setOpen } = await mount(confirmDialog, () => {
    flushSync(() => setOpen(false))
    return new Promise(() => {})
  })
  buttonByText('Go').click()
  await closed()
  setOpen(true)
  await vi.waitFor(() => buttonByText('Go'))
  await userEvent.keyboard('{Escape}')
  await closed()
  expect(onOpenChange.mock.calls).toEqual([[false]])
})

test('under StrictMode an opening waits for its own work and the next one starts fresh', async () => {
  const { work } = jobs()
  const { onOpenChange, reopen } = await mount(confirmDialog, work, true)
  buttonByText('Go').click()
  await settled()
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
  await reopen()
  await userEvent.keyboard('{Escape}')
  await closed()
})

test('each opening gets its own signal, aborted once when that opening closes', async () => {
  const signals: AbortSignal[] = []
  const aborted = vi.fn()
  const { reopen, setOpen } = await mount((_, open, onOpenChange) => (
    <lib.ConfirmDialog
      kind="confirm" title="Delete?" confirmLabel="Go" open={open} onOpenChange={onOpenChange}
      onConfirm={({ signal }: { signal: AbortSignal }) => {
        const opening = signals.push(signal)
        signal.addEventListener('abort', () => aborted(opening))
        return new Promise(() => {})
      }}
    />
  ), jobs().work)
  buttonByText('Go').click()
  await settled()
  await reopen()
  buttonByText('Go').click()
  await settled()
  expect(signals.map((s) => s.aborted)).toEqual([true, false])
  setOpen(false)
  await closed()
  expect(aborted.mock.calls).toEqual([[1], [2]])
})

test('a close and an open in the same update are the same opening, so it keeps waiting', async () => {
  const { work } = jobs()
  const { onOpenChange, setOpen } = await mount(layoutDialog, work)
  buttonByText('Go').click()
  await settled()
  flushSync(() => { setOpen(false); setOpen(true) })
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
})

test('open from untyped code: a new truthy value stays the same opening, and a falsy one renders nothing', async () => {
  const { work } = jobs()
  const onOpenChange = vi.fn()
  root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  const render = (open: unknown) => flushSync(() => root.render(<lib.Dialog open={open} onOpenChange={onOpenChange}><lib.DialogLayout actions={[{ label: 'Go', onClick: work }]} /></lib.Dialog>))
  for (const open of [undefined, null, 0, NaN, '']) {
    render(open)
    expect(frame()).toBeNull()
  }
  render({ item: 1 })
  buttonByText('Go').click()
  await settled()
  render({ item: 2 })
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
  render(null)
  expect(frame()).toBeNull()
})
