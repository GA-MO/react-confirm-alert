import { useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type ReactElement } from 'react'
import { closeDialog as closeEntry, openEntry } from './lifecycle'
import { isBusy, runtime, store, submitKey, update } from './store'
import { FrameContext, useSlot } from './classNames'
import type {
  AlertOptions,
  ConfirmOptions,
  CustomOptions,
  DialogButton,
  DialogHandle,
  DialogId,
  DialogRenderProps,
  EntryOptions,
  PromptOptions
} from './types'

type Body = (props: DialogRenderProps<any>, signal: AbortSignal) => ReactNode

// Opens an entry whose result settles once: with the value passed to close(), or with the kind's
// dismiss value for Escape, an outside click, closeAll or an aborted signal.
function open<R> (options: Omit<EntryOptions, 'render'>, dismissValue: R, body: Body) {
  if (typeof document === 'undefined') {
    return { id: '' as DialogId, result: Promise.reject(new Error('react-confirm-alert: dialogs need a browser')) as Promise<R> }
  }
  const controller = new AbortController()
  let resolve!: (value: R) => void
  const result = new Promise<R>((r) => { resolve = r })
  const settle = (value: unknown) => {
    if (controller.signal.aborted) return
    controller.abort()
    options.signal?.removeEventListener('abort', onAbort)
    resolve(value === undefined ? dismissValue : value as R)
  }
  const render = (props: DialogRenderProps<any>) => <>{body(props, controller.signal)}</>
  const onAbort = () => closeEntry(id)
  const id = openEntry({ ...options, render }, null, options.strategy ?? runtime().defaults.strategy ?? 'stack', settle)
  options.signal?.addEventListener('abort', onAbort, { once: true })
  if (options.signal?.aborted) closeEntry(id)
  return { id, result }
}

export function Body ({ props, children }: { props: DialogRenderProps<any>, children: ReactNode }): ReactElement {
  const slot = useSlot()
  const frame = useContext(FrameContext)
  return (
    <div {...slot('body')}>
      {props.title && <h1 id={props.titleId} {...slot('title')}>{props.title}</h1>}
      {props.message != null && (typeof props.message === 'object'
        ? <div id={props.descriptionId} {...slot('message')}>{props.message}</div>
        : <p id={props.descriptionId} {...slot('message')}>{props.message}</p>)}
      {props.content != null && <FrameContext.Provider value={{ ...frame, inBody: true }}>{props.content}</FrameContext.Provider>}
      {children}
    </div>
  )
}

// Which button waits. While one does, the frame has data-busy and Escape and outside clicks wait too.
export function useBusy (id: DialogId | undefined, key = id): [number | null, (index: number | null) => void] {
  const [busy, setBusy] = useState<number | null>(null)
  const mark = (index: number | null) => {
    if (id && key) {
      if (index === null) runtime().busy.delete(key)
      else runtime().busy.add(key)
      runtime().frames.get(id)?.frame.toggleAttribute('data-busy', isBusy(id))
    }
    setBusy(index)
  }
  return [busy, mark]
}

export function Buttons<R> ({ props, signal: getSignal, focus }: { props: DialogRenderProps<R>, signal: () => AbortSignal, focus: number }): ReactElement {
  const slot = useSlot()
  const [busy, setBusy] = useBusy(props.id)
  const press = async (button: DialogButton<R>, index: number) => {
    const signal = getSignal()
    let waiting = false
    try {
      const outcome = button.onClick?.({ close: props.close, dismiss: props.dismiss, signal })
      if (!(outcome instanceof Promise)) {
        if (outcome !== false) props.close(button.value as R)
        return
      }
      waiting = true
      setBusy(index)
      if ((await outcome) !== false && !signal.aborted) props.close(button.value as R)
    } catch (error) {
      console.error(error)
    } finally {
      if (waiting) setBusy(null)
    }
  }
  return (
    <div {...slot('actions')}>
      {props.buttons.map(({ label, value, variant = 'secondary', onClick, disabled, className, ...rest }, i) => (
        <button
          key={i}
          type='button'
          {...rest}
          {...slot('button', className)}
          data-variant={variant}
          data-busy={busy === i ? '' : undefined}
          data-autofocus={i === focus ? '' : undefined}
          aria-busy={busy === i || undefined}
          disabled={disabled || busy !== null}
          onClick={() => { void press(props.buttons[i]!, i) }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

const choice = (focus: number): Body => (props, signal) => (
  <Body props={props}><Buttons props={props} signal={() => signal} focus={focus} /></Body>
)

const normalize = <O,>(input: string | O): O => (typeof input === 'string' ? { title: input } as O : input)

export const alertButtons = (options: Omit<AlertOptions, 'kind'>): DialogButton<any>[] => [
  { label: options.okLabel ?? runtime().defaults.labels?.ok ?? 'OK', variant: 'primary' }
]

export function alert (input: string | Omit<AlertOptions, 'kind'>): Promise<void> {
  const options = normalize(input)
  return open<void>({ ...options, kind: 'alert', buttons: alertButtons(options) }, undefined, choice(0)).result
}

export const confirmButtons = (options: Omit<ConfirmOptions, 'kind'>): DialogButton<boolean>[] => [
  { label: options.cancelLabel ?? runtime().defaults.labels?.cancel ?? 'Cancel', value: false },
  {
    label: options.confirmLabel ?? runtime().defaults.labels?.confirm ?? 'Confirm',
    value: true,
    variant: options.tone === 'danger' ? 'danger' : 'primary',
    onClick: options.onConfirm && (({ signal }) => options.onConfirm!({ signal }))
  }
]

export function confirm (input: string | Omit<ConfirmOptions, 'kind'>): Promise<boolean> {
  const options = normalize(input)
  return open({ ...options, kind: 'confirm', tone: options.tone, buttons: confirmButtons(options) }, false, choice(options.tone === 'danger' ? 0 : 1)).result
}

interface PromptBodyProps {
  props: DialogRenderProps<string>
  options: Omit<PromptOptions, 'kind'>
  onSubmit?: (value: string) => void | Promise<void>
}

export function PromptBody ({ props, options, onSubmit }: PromptBodyProps): ReactElement {
  const [error, setError] = useState<string | null>()
  const key = submitKey(props.id)
  const [index, setBusy] = useBusy(props.id, key)
  const busy = index !== null
  const slot = useSlot()
  const inputId = useId()
  const errorId = useId()
  // In place, unmounting is closing, and the next opening has the same id. A prompt() can unmount
  // while open, when its host goes away. Not a layout effect: Suspense runs those when it hides.
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = !onSubmit
      if (onSubmit) setBusy(null)
    }
  }, [])
  // The submit is always prevented: method=dialog would close the dialog before validate runs.
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (runtime().busy.has(key)) return
    runtime().busy.add(key)
    // Only an answer that comes later shows as busy: disabling OK takes the focus from it.
    const wait = <T,>(answer: T) => {
      if (answer instanceof Object && live.current) setBusy(0)
      return answer
    }
    const value = (event.currentTarget.elements.namedItem('value') as HTMLInputElement).value
    try {
      const message = await wait(options.validate?.(value))
      if (!live.current) return
      setError(message)
      if (message) return
      await wait(onSubmit?.(value))
      if (live.current) props.close(value)
    } catch (error) {
      console.error(error)
    } finally {
      if (live.current) setBusy(null)
    }
  }
  return (
    <form method='dialog' noValidate onSubmit={(e) => { void submit(e) }}>
      <Body props={props}>
        <div {...slot('field')}>
          {options.label && <label htmlFor={inputId} {...slot('label')}>{options.label}</label>}
          <input
            id={inputId}
            name='value'
            data-autofocus=''
            defaultValue={options.defaultValue}
            {...options.inputProps}
            {...slot('input', options.inputProps?.className)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
          {error && <p id={errorId} {...slot('error')}>{error}</p>}
        </div>
        <div {...slot('actions')}>
          <button type='button' {...slot('button')} data-variant='secondary' disabled={busy} onClick={() => { if (!runtime().busy.has(key)) props.dismiss() }}>
            {options.cancelLabel ?? runtime().defaults.labels?.cancel ?? 'Cancel'}
          </button>
          <button type='submit' {...slot('button')} data-variant='primary' aria-busy={busy || undefined} disabled={busy}>
            {options.submitLabel ?? runtime().defaults.labels?.submit ?? 'OK'}
          </button>
        </div>
      </Body>
    </form>
  )
}

export function prompt (input: string | Omit<PromptOptions, 'kind'>): Promise<string | null> {
  const options = normalize(input)
  return open<string | null>({ ...options, kind: 'prompt' }, null, (props) => <PromptBody props={props} options={options} />).result
}

export function openDialog<R = void> (options: Omit<CustomOptions<R>, 'kind'>): DialogHandle<R> {
  const { render: Render, ...rest } = options
  const { id, result } = open<R | undefined>({ ...rest, kind: 'custom' }, undefined, (props) => <Render {...props} />)
  return {
    id,
    result,
    close: (value) => {
      store.get().entries.find((e) => e.id === id)?.settle(value)
      closeEntry(id)
    },
    dismiss: () => closeEntry(id),
    update: (patch) => store.set(update(store.get(), id, patch as Partial<EntryOptions>))
  }
}

export function closeDialog (id: DialogId): void {
  closeEntry(id)
}

// Queued entries go first, so closing an open one cannot promote a queued one that is about to close.
export function closeAll (): void {
  for (const entry of [...store.get().entries].reverse()) closeEntry(entry.id)
}
