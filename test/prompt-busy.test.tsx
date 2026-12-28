import React, { Suspense, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import 'react-confirm-alert/src/react-confirm-alert.css'
import { buttonByText, cleanupPage, loadV3, setupPage, spyConsole } from './v3'

let lib: any
let roots: Root[] = []

beforeEach(async () => {
  setupPage()
  lib = await loadV3()
})
afterEach(() => {
  lib.closeAll()
  for (const root of roots) root.unmount()
  roots = []
  vi.restoreAllMocks()
  cleanupPage()
})

const settled = () => new Promise((r) => setTimeout(r, 50))
const frame = () => document.querySelector<HTMLElement>('[data-rca]')
const clickOutside = () => {
  frame()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  frame()!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}
const dismissals: [string, () => unknown][] = [
  ['Escape', () => userEvent.keyboard('{Escape}')],
  ['Cancel', () => buttonByText('Cancel').click()],
  ['an outside click', clickOutside]
]

function deferred<T> () {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

async function openPrompt (options: Record<string, unknown>): Promise<Promise<string | null>[]> {
  const result = lib.prompt({ title: 'Name', defaultValue: 'Ada', ...options })
  await vi.waitFor(() => buttonByText('OK'))
  return [result]
}

async function openInPlace (props: Record<string, unknown>) {
  let setOpen!: (open: boolean) => void
  const onOpenChange = vi.fn((open: boolean) => setOpen(open))
  function App () {
    const [open, set] = useState(true)
    setOpen = set
    return <lib.ConfirmDialog kind="prompt" title="Name" defaultValue="Ada" open={open} onOpenChange={onOpenChange} {...props} />
  }
  const root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  roots.push(root)
  root.render(<App />)
  await vi.waitFor(() => buttonByText('OK'))
  return { root, onOpenChange, setOpen: (open: boolean) => setOpen(open) }
}

test.each(dismissals)('%s waits while prompt() validates, and the prompt resolves the typed value', async (_, dismiss) => {
  const check = deferred<string | null>()
  const [result] = await openPrompt({ validate: () => check.promise })
  buttonByText('OK').click()
  await settled()
  await dismiss()
  await settled()
  check.resolve(null)
  await expect(result).resolves.toBe('Ada')
})

test.each(dismissals)('%s works again after a validate that waited returns an error', async (_, dismiss) => {
  const check = deferred<string | null>()
  const [result] = await openPrompt({ validate: () => check.promise })
  buttonByText('OK').click()
  await settled()
  check.resolve('Taken')
  await vi.waitFor(() => expect(document.body.textContent).toContain('Taken'))
  await dismiss()
  await expect(result).resolves.toBe(null)
})

test('closeAll closes a prompt at once while validate waits, and the late answer changes nothing', async () => {
  const check = deferred<string | null>()
  const [result] = await openPrompt({ validate: () => check.promise })
  buttonByText('OK').click()
  await settled()
  lib.closeAll()
  await expect(result).resolves.toBe(null)
  await vi.waitFor(() => expect(frame()).toBeNull())
  check.resolve(null)
  await settled()
  expect(frame()).toBeNull()
})

test('a validate that returns a thenable makes the prompt wait like a Promise does', async () => {
  let answer!: (message: string | null) => void
  const [result] = await openPrompt({ validate: () => ({ then: (done: typeof answer) => { answer = done } }) })
  buttonByText('OK').click()
  await settled()
  await userEvent.keyboard('{Escape}')
  answer(null)
  await expect(result).resolves.toBe('Ada')
})

test.each(dismissals)('%s waits while onSubmit runs in place', async (_, dismiss) => {
  const save = deferred<void>()
  const { onOpenChange } = await openInPlace({ onSubmit: () => save.promise })
  buttonByText('OK').click()
  await settled()
  await dismiss()
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
  save.resolve()
  await vi.waitFor(() => expect(frame()).toBeNull())
  expect(onOpenChange.mock.calls).toEqual([[false]])
})

test.each([['one after the other', settled], ['in the same task', () => {}]])('two clicks on OK %s call onSubmit once', async (_, between) => {
  const save = deferred<void>()
  const onSubmit = vi.fn(() => save.promise)
  await openInPlace({ onSubmit })
  buttonByText('OK').click()
  await between()
  buttonByText('OK').click()
  await settled()
  expect(onSubmit.mock.calls).toEqual([['Ada']])
  save.resolve()
  await vi.waitFor(() => expect(frame()).toBeNull())
})

test('a click on Cancel right after OK, before the prompt renders as busy, does not close it', async () => {
  const save = deferred<void>()
  const { onOpenChange } = await openInPlace({ onSubmit: () => save.promise })
  buttonByText('OK').click()
  buttonByText('Cancel').click()
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
  save.resolve()
  await vi.waitFor(() => expect(frame()).toBeNull())
})

test('a prompt that becomes another kind during validate does not submit', async () => {
  const check = deferred<string | null>()
  const onSubmit = vi.fn()
  const onOpenChange = vi.fn()
  const { root } = await openInPlace({ onSubmit })
  const Step = lib.ConfirmDialog
  root.render(<Step kind="prompt" title="Name" open onOpenChange={onOpenChange} validate={() => check.promise} onSubmit={onSubmit} />)
  await settled()
  buttonByText('OK').click()
  await settled()
  root.render(<Step kind="confirm" title="Sure?" open onOpenChange={onOpenChange} />)
  await vi.waitFor(() => buttonByText('Confirm'))
  check.resolve(null)
  await settled()
  expect(onSubmit).not.toHaveBeenCalled()
  expect(onOpenChange).not.toHaveBeenCalled()
})

test('under StrictMode a prompt waits and submits once', async () => {
  const save = deferred<void>()
  const onSubmit = vi.fn(() => save.promise)
  const { root, onOpenChange } = await openInPlace({})
  root.render(<React.StrictMode><lib.ConfirmDialog kind="prompt" title="Strict" defaultValue="Ada" open onOpenChange={onOpenChange} onSubmit={onSubmit} /></React.StrictMode>)
  await vi.waitFor(() => expect(document.body.textContent).toContain('Strict'))
  buttonByText('OK').click()
  await settled()
  buttonByText('OK').click()
  await userEvent.keyboard('{Escape}')
  expect(onSubmit.mock.calls).toEqual([['Ada']])
  expect(onOpenChange).not.toHaveBeenCalled()
  save.resolve()
  await vi.waitFor(() => expect(onOpenChange.mock.calls).toEqual([[false]]))
})

test.each([['finishes', null, 'Ada'], ['returns an error', 'Taken', null]])('a prompt whose host unmounts while validate waits still waits, and validate then %s', async (_, answer, expected) => {
  const check = deferred<string | null>()
  const validate = vi.fn(() => check.promise)
  const root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  root.render(<lib.DialogHost />)
  await settled()
  const [result] = await openPrompt({ validate })
  buttonByText('OK').click()
  await settled()
  root.unmount()
  await vi.waitFor(() => expect(document.getElementById('react-confirm-alert')?.textContent).toContain('Name'))
  buttonByText('OK').click()
  buttonByText('Cancel').click()
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(validate).toHaveBeenCalledTimes(1)
  check.resolve(answer)
  await settled()
  if (answer) await userEvent.keyboard('{Escape}')
  await expect(result).resolves.toBe(expected)
})

test('a prompt that Suspense hides while onSubmit runs still closes when it finishes', async () => {
  const save = deferred<void>()
  const load = deferred<void>()
  const onOpenChange = vi.fn()
  const onSubmit = vi.fn(() => save.promise)
  let loaded = true
  const List = () => { if (!loaded) throw load.promise; return null }
  const App = () => (
    <Suspense fallback={<i>loading</i>}>
      <List />
      <lib.ConfirmDialog kind="prompt" title="Name" defaultValue="Ada" open onOpenChange={onOpenChange} onSubmit={onSubmit} />
    </Suspense>
  )
  const root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  roots.push(root)
  root.render(<App />)
  await vi.waitFor(() => buttonByText('OK'))
  buttonByText('OK').click()
  await settled()
  loaded = false
  root.render(<App />)
  await vi.waitFor(() => expect(document.querySelector('i')).not.toBeNull())
  loaded = true
  load.resolve()
  await vi.waitFor(() => expect(document.querySelector('i')).toBeNull())
  expect(onOpenChange).not.toHaveBeenCalled()
  save.resolve()
  await vi.waitFor(() => expect(onOpenChange.mock.calls).toEqual([[false]]))
  expect(onSubmit).toHaveBeenCalledTimes(1)
})

test('a button in the content that finishes first does not end the wait for validate', async () => {
  const check = deferred<string | null>()
  const upload = deferred<void>()
  const content = <lib.DialogLayout actions={[{ label: 'Upload', onClick: () => upload.promise }]} />
  const [result] = await openPrompt({ content, validate: () => check.promise })
  buttonByText('Upload').click()
  buttonByText('OK').click()
  await settled()
  upload.resolve()
  await settled()
  expect(frame()!.hasAttribute('data-busy')).toBe(true)
  await userEvent.keyboard('{Escape}')
  await settled()
  check.resolve(null)
  await expect(result).resolves.toBe('Ada')
})

test('an async validate error leaves a waiting button in the content waiting', async () => {
  const result = vi.fn()
  const content = <lib.DialogLayout actions={[{ label: 'Upload', onClick: () => new Promise(() => {}) }]} />
  const [opened] = await openPrompt({ content, validate: () => Promise.resolve('Taken') })
  void opened!.then(result)
  buttonByText('Upload').click()
  buttonByText('OK').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('Taken'))
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(result).not.toHaveBeenCalled()
})

test('ConfirmDialog without onSubmit logs the mistake and stays open', async () => {
  const { error } = spyConsole()
  const { onOpenChange } = await openInPlace({})
  buttonByText('OK').click()
  await vi.waitFor(() => expect(error).toHaveBeenCalled())
  await settled()
  expect(onOpenChange).not.toHaveBeenCalled()
})

test('a sync validate error leaves a waiting button in the content waiting', async () => {
  const result = vi.fn()
  const content = <lib.DialogLayout actions={[{ label: 'Upload', onClick: () => new Promise(() => {}) }]} />
  const [opened] = await openPrompt({ content, validate: () => 'Required' })
  void opened!.then(result)
  buttonByText('Upload').click()
  await settled()
  buttonByText('OK').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('Required'))
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(result).not.toHaveBeenCalled()
})

test('a sync validate never disables OK, so it keeps the focus', async () => {
  await openPrompt({ validate: () => 'Required' })
  const ok = buttonByText('OK')
  const disabled = vi.fn()
  const observer = new MutationObserver(disabled)
  observer.observe(ok, { attributes: true, attributeFilter: ['disabled'] })
  ok.focus()
  ok.click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('Required'))
  await settled()
  observer.disconnect()
  expect(disabled).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(ok)
})

test('a form submitted from code while onSubmit runs does not submit twice', async () => {
  const onSubmit = vi.fn(() => new Promise<void>(() => {}))
  await openInPlace({ onSubmit })
  buttonByText('OK').click()
  await settled()
  document.querySelector('form')!.requestSubmit()
  await settled()
  expect(onSubmit).toHaveBeenCalledTimes(1)
})

test('a parent that closes the prompt during validate gets no onSubmit, and the next opening starts fresh', async () => {
  const first = deferred<string | null>()
  const second = deferred<string | null>()
  const validate = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const onSubmit = vi.fn()
  const { setOpen, onOpenChange } = await openInPlace({ validate, onSubmit })
  buttonByText('OK').click()
  await settled()
  setOpen(false)
  await vi.waitFor(() => expect(frame()).toBeNull())
  setOpen(true)
  await vi.waitFor(() => expect(buttonByText('OK').disabled).toBe(false))
  buttonByText('OK').click()
  await settled()
  first.resolve(null)
  await settled()
  await userEvent.keyboard('{Escape}')
  await settled()
  expect(onSubmit).not.toHaveBeenCalled()
  expect(onOpenChange).not.toHaveBeenCalled()
  second.resolve(null)
  await vi.waitFor(() => expect(frame()).toBeNull())
  expect(onSubmit.mock.calls).toEqual([['Ada']])
})

test('Escape closes a prompt reopened while the validate of the last opening still runs', async () => {
  const { setOpen } = await openInPlace({ validate: () => new Promise(() => {}), onSubmit: () => {} })
  buttonByText('OK').click()
  await settled()
  setOpen(false)
  await vi.waitFor(() => expect(frame()).toBeNull())
  setOpen(true)
  await vi.waitFor(() => buttonByText('OK'))
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(frame()).toBeNull())
})

test('an onSubmit that closes the prompt at once and then keeps working does not hold the next opening', async () => {
  const { setOpen } = await openInPlace({
    onSubmit: () => {
      flushSync(() => setOpen(false))
      return new Promise(() => {})
    }
  })
  buttonByText('OK').click()
  await vi.waitFor(() => expect(frame()).toBeNull())
  setOpen(true)
  await vi.waitFor(() => buttonByText('OK'))
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(frame()).toBeNull())
})

test('an answer that arrives while a slow render closes the prompt does not submit', async () => {
  const check = deferred<string | null>()
  const onSubmit = vi.fn()
  const onOpenChange = vi.fn()
  function SlowParent ({ open }: { open: boolean }) {
    useLayoutEffect(() => () => check.resolve(null), [open])
    for (const end = performance.now() + 20; performance.now() < end;);
    return <lib.ConfirmDialog kind="prompt" title="Name" open={open} onOpenChange={onOpenChange} validate={() => check.promise} onSubmit={onSubmit} />
  }
  const root = createRoot(document.getElementById('app')!.appendChild(document.createElement('div')))
  roots.push(root)
  root.render(<SlowParent open />)
  await vi.waitFor(() => buttonByText('OK'))
  buttonByText('OK').click()
  await settled()
  root.render(<SlowParent open={false} />)
  await vi.waitFor(() => expect(frame()).toBeNull())
  await settled()
  expect(onSubmit).not.toHaveBeenCalled()
  expect(onOpenChange).not.toHaveBeenCalled()
})

test('a submit that fails before validate runs logs the error and leaves Cancel working', async () => {
  const { error } = spyConsole()
  const [result] = await openPrompt({ inputProps: { name: 'email' } })
  buttonByText('OK').click()
  await vi.waitFor(() => expect(error).toHaveBeenCalled())
  buttonByText('Cancel').click()
  await expect(result).resolves.toBe(null)
})

test('a prompt unmounted during validate does not call onSubmit', async () => {
  const check = deferred<string | null>()
  const onSubmit = vi.fn()
  const { root } = await openInPlace({ validate: () => check.promise, onSubmit })
  buttonByText('OK').click()
  await settled()
  root.render(null)
  await vi.waitFor(() => expect(frame()).toBeNull())
  check.resolve(null)
  await settled()
  expect(onSubmit).not.toHaveBeenCalled()
})

test.each([
  ['rejects', () => Promise.reject(new Error('down'))],
  ['throws', () => { throw new Error('down') }]
])('an onSubmit that %s logs the error and leaves the prompt open to try again', async (_, fail) => {
  const { error } = spyConsole()
  const onSubmit = vi.fn(fail)
  await openInPlace({ onSubmit })
  buttonByText('OK').click()
  await vi.waitFor(() => expect(error).toHaveBeenCalled())
  await vi.waitFor(() => expect(buttonByText('OK').disabled).toBe(false))
  buttonByText('OK').click()
  await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
  await settled()
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(frame()).toBeNull())
})

test('the validate error goes away while onSubmit runs with a value that passed', async () => {
  const save = deferred<void>()
  await openInPlace({ validate: (v: string) => (v === 'Ada' ? 'Taken' : null), onSubmit: () => save.promise })
  buttonByText('OK').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('Taken'))
  await userEvent.fill(document.querySelector('input')!, 'Grace')
  buttonByText('OK').click()
  await settled()
  expect(document.body.textContent).not.toContain('Taken')
  save.resolve()
  await vi.waitFor(() => expect(frame()).toBeNull())
})
