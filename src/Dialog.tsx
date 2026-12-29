import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type ReactElement } from 'react'
import { alertButtons, Body, Buttons, confirmButtons, PromptBody } from './api'
import { DialogFrame } from './DialogFrame'
import { syncPage } from './page'
import { runtime, store } from './store'
import { styleLayers } from './classNames'
import type { DialogClassNames, AlertOptions, ConfirmOptions, DialogId, DialogRenderProps, PromptOptions } from './types'

interface InPlace {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export interface DialogProps extends InPlace {
  children: ReactNode
  modal?: boolean | undefined
  closeOnEscape?: boolean | undefined
  closeOnClickOutside?: boolean | undefined
  onKeyDown?: ((event: KeyboardEvent<HTMLElement>, close: () => void) => void) | undefined
  unstyled?: boolean | undefined
  classNames?: DialogClassNames | undefined
  'aria-label'?: string | undefined
  'aria-labelledby'?: string | undefined
  'aria-describedby'?: string | undefined
}

type Declarative<O> = InPlace & Omit<O, 'signal' | 'strategy'>
export type ConfirmDialogProps =
  | Declarative<AlertOptions>
  | Declarative<ConfirmOptions>
  | (Declarative<PromptOptions> & { onSubmit: (value: string) => void | Promise<void> })

const subscribeNever = () => () => {}

// A new id for each opening, null while closed: work left by the last opening is busy under its own id.
// Closed on the server and during hydration: a modal needs JavaScript anyway, and this way class names
// set on the client cannot cause a mismatch.
function useOpening (open: boolean): DialogId | null {
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false)
  const [id, setId] = useState<DialogId | null>(null)
  if (!(open && hydrated) !== !id) setId(id ? null : store.nextId())
  useLayoutEffect(() => {
    if (!id) return
    runtime().inPlace++
    syncPage()
    return () => {
      runtime().inPlace--
      syncPage()
    }
  }, [id])
  return id
}

/** A dialog rendered where it is placed, so its children read the latest state of the component (#63 #66). */
export function Dialog (props: DialogProps): ReactElement | null {
  const id = useOpening(props.open)
  if (!id) return null
  return (
    <DialogFrame
      id={id}
      modal={props.modal ?? runtime().defaults.modal ?? true}
      state='open'
      kind='custom'
      layers={styleLayers(props, false)}
      label={props['aria-label']}
      labelledBy={props['aria-labelledby']}
      describedBy={props['aria-describedby']}
      role='dialog'
      closeOnClickOutside={props.closeOnClickOutside ?? runtime().defaults.closeOnClickOutside ?? true}
      closeOnEscape={props.closeOnEscape ?? runtime().defaults.closeOnEscape ?? true}
      legacy={false}
      onKeyDown={props.onKeyDown}
      onDismiss={() => props.onOpenChange(false)}
    >
      {props.children}
    </DialogFrame>
  )
}

/** confirm, alert or prompt rendered in place and driven by `open`. */
export function ConfirmDialog (props: ConfirmDialogProps): ReactElement | null {
  const titleId = useId()
  const descriptionId = useId()
  // A fresh signal per opening, aborted when the dialog closes while a button waits. Made in the
  // effect, so StrictMode's extra cleanup aborts a controller that the second run replaces.
  const controller = useRef<AbortController>(new AbortController())
  useLayoutEffect(() => {
    if (!props.open) return
    const current = new AbortController()
    controller.current = current
    return () => current.abort()
  }, [props.open])
  const id = useOpening(props.open)
  if (!id) return null

  const hide = () => props.onOpenChange(false)
  const base: Omit<DialogRenderProps<any>, 'buttons'> = {
    id, titleId, descriptionId, title: props.title, message: props.message, content: props.content, close: hide, dismiss: hide, onClose: hide
  }
  let body: ReactNode
  if (props.kind === 'prompt') {
    body = <PromptBody props={{ ...base, buttons: [] }} options={props} onSubmit={(value) => props.onSubmit(value)} />
  } else {
    const danger = props.kind === 'confirm' && props.tone === 'danger'
    const renderProps = { ...base, buttons: props.kind === 'alert' ? alertButtons(props) : confirmButtons(props) }
    body = <Body props={renderProps}><Buttons props={renderProps} signal={() => controller.current.signal} focus={props.kind === 'alert' || danger ? 0 : 1} /></Body>
  }
  return (
    <DialogFrame
      id={id}
      modal={props.modal ?? runtime().defaults.modal ?? true}
      state='open'
      kind={props.kind}
      layers={styleLayers(props, false)}
      tone={props.kind === 'confirm' ? props.tone : undefined}
      labelledBy={props.title ? titleId : undefined}
      describedBy={props.message ? descriptionId : undefined}
      role={props.kind === 'prompt' ? 'dialog' : 'alertdialog'}
      closeOnClickOutside={props.closeOnClickOutside ?? runtime().defaults.closeOnClickOutside ?? true}
      closeOnEscape={props.closeOnEscape ?? runtime().defaults.closeOnEscape ?? true}
      legacy={false}
      onKeyDown={props.onKeyDown}
      onDismiss={hide}
    >
      {body}
    </DialogFrame>
  )
}
