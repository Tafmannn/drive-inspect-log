import * as React from "react"

import type {
  ToastActionElement,
  ToastProps,
} from "@/components/ui/toast"

import { sanitizeErrorText } from "@/lib/userFacingError"

// Up to three stack (newest first) so an error is never instantly replaced by
// the next notification. Dismissed toasts leave state after their exit animation.
// See docs/visual-refinement/NOTIFICATION_STANDARD.md.
const TOAST_LIMIT = 3
const TOAST_REMOVE_DELAY = 1000

type ToastVariant = NonNullable<ToastProps["variant"]>

/** Auto-dismiss by severity: routine news goes quickly, actionable errors stay
 *  readable, and progress / offline / critical states stay until resolved. */
export const TOAST_DURATION: Record<ToastVariant, number> = {
  default: 4000,
  success: 4000,
  info: 5000,
  warning: 7000,
  destructive: 8000,
  progress: Infinity,
  offline: Infinity,
  critical: Infinity,
}

type ToasterToast = ToastProps & {
  id: string
  title?: React.ReactNode
  description?: React.ReactNode
  action?: ToastActionElement
}

const actionTypes = {
  ADD_TOAST: "ADD_TOAST",
  UPDATE_TOAST: "UPDATE_TOAST",
  DISMISS_TOAST: "DISMISS_TOAST",
  REMOVE_TOAST: "REMOVE_TOAST",
} as const

let count = 0

function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER
  return count.toString()
}

type ActionType = typeof actionTypes

type Action =
  | {
      type: ActionType["ADD_TOAST"]
      toast: ToasterToast
    }
  | {
      type: ActionType["UPDATE_TOAST"]
      toast: Partial<ToasterToast>
    }
  | {
      type: ActionType["DISMISS_TOAST"]
      toastId?: ToasterToast["id"]
    }
  | {
      type: ActionType["REMOVE_TOAST"]
      toastId?: ToasterToast["id"]
    }

interface State {
  toasts: ToasterToast[]
}

const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

const addToRemoveQueue = (toastId: string) => {
  if (toastTimeouts.has(toastId)) {
    return
  }

  const timeout = setTimeout(() => {
    toastTimeouts.delete(toastId)
    dispatch({
      type: "REMOVE_TOAST",
      toastId: toastId,
    })
  }, TOAST_REMOVE_DELAY)

  toastTimeouts.set(toastId, timeout)
}

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case "ADD_TOAST":
      return {
        ...state,
        toasts: [action.toast, ...state.toasts].slice(0, TOAST_LIMIT),
      }

    case "UPDATE_TOAST":
      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === action.toast.id ? { ...t, ...action.toast } : t
        ),
      }

    case "DISMISS_TOAST": {
      const { toastId } = action

      // ! Side effects ! - This could be extracted into a dismissToast() action,
      // but I'll keep it here for simplicity
      if (toastId) {
        addToRemoveQueue(toastId)
      } else {
        state.toasts.forEach((toast) => {
          addToRemoveQueue(toast.id)
        })
      }

      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === toastId || toastId === undefined
            ? {
                ...t,
                open: false,
              }
            : t
        ),
      }
    }
    case "REMOVE_TOAST":
      if (action.toastId === undefined) {
        return {
          ...state,
          toasts: [],
        }
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== action.toastId),
      }
  }
}

const listeners: Array<(state: State) => void> = []

let memoryState: State = { toasts: [] }

function dispatch(action: Action) {
  memoryState = reducer(memoryState, action)
  listeners.forEach((listener) => {
    listener(memoryState)
  })
}

type Toast = Omit<ToasterToast, "id">

function textKey(node: React.ReactNode): string {
  return typeof node === "string" || typeof node === "number" ? String(node) : ""
}

function toast({ ...props }: Toast) {
  const variant: ToastVariant = props.variant ?? "default"

  // Never show raw database / network / runtime text. The original stays in the
  // console for diagnostics; app-written messages pass through unchanged.
  if ((variant === "destructive" || variant === "critical") && typeof props.description === "string") {
    const friendly = props.description.trim() ? sanitizeErrorText(props.description) : props.description
    if (friendly !== props.description) {
      console.warn("[toast] technical error text replaced for display:", props.description)
      props = { ...props, description: friendly }
    }
  }

  // The same message already on screen is not stacked again (double taps,
  // repeated retries, effects firing twice).
  const duplicate = memoryState.toasts.find(
    (t) =>
      t.open !== false &&
      (t.variant ?? "default") === variant &&
      textKey(t.title) === textKey(props.title) &&
      textKey(t.description) === textKey(props.description) &&
      (textKey(props.title) !== "" || textKey(props.description) !== "")
  )
  if (duplicate) {
    return {
      id: duplicate.id,
      dismiss: () => dispatch({ type: "DISMISS_TOAST", toastId: duplicate.id }),
      update: (next: ToasterToast) => dispatch({ type: "UPDATE_TOAST", toast: { ...next, id: duplicate.id } }),
    }
  }

  const id = genId()

  const update = (props: ToasterToast) =>
    dispatch({
      type: "UPDATE_TOAST",
      toast: { ...props, id },
    })
  const dismiss = () => dispatch({ type: "DISMISS_TOAST", toastId: id })

  dispatch({
    type: "ADD_TOAST",
    toast: {
      duration: TOAST_DURATION[variant],
      ...props,
      id,
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss()
      },
    },
  })

  return {
    id: id,
    dismiss,
    update,
  }
}

function useToast() {
  const [state, setState] = React.useState<State>(memoryState)

  React.useEffect(() => {
    listeners.push(setState)
    return () => {
      const index = listeners.indexOf(setState)
      if (index > -1) {
        listeners.splice(index, 1)
      }
    }
  }, [state])

  return {
    ...state,
    toast,
    dismiss: (toastId?: string) => dispatch({ type: "DISMISS_TOAST", toastId }),
  }
}

export { useToast, toast }
