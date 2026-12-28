// Petite couche de compatibilité pour les outils repris de PaceApp (éditeur PDF) : bouton à variantes,
// panneau latéral, messages brefs et fusion de classes, avec les mêmes noms que dans PaceApp.
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cx } from './ui'

export const cn = (...parts: (string | false | null | undefined)[]) => cx(...parts)

const VARIANT = {
  default: 'bg-plan text-white hover:bg-plan-dark',
  ghost: 'bg-transparent hover:bg-paper',
  outline: 'border border-line bg-sheet hover:bg-paper',
  secondary: 'bg-paper text-ink hover:bg-line-2',
  destructive: 'bg-bad text-white hover:opacity-90',
} as const
const SIZE = { default: 'h-9 px-3 text-[0.875rem]', sm: 'h-8 px-2.5 text-[0.8125rem]', icon: 'h-9 w-9' } as const

export function Button({
  variant = 'default',
  size = 'default',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANT; size?: keyof typeof SIZE }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-45',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

/** Panneau latéral (liste des pages) */
export function Sheet({ open, onOpenChange, children }: { open: boolean; onOpenChange: (o: boolean) => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOpenChange(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[120]">
      <div className="absolute inset-0 bg-black/40" onClick={() => onOpenChange(false)} />
      {children}
    </div>,
    document.body,
  )
}
export function SheetContent({ className, children }: { side?: 'right' | 'left'; className?: string; children: ReactNode }) {
  return <div className={cx('absolute inset-y-0 right-0 bg-sheet text-ink shadow-2xl', className)}>{children}</div>
}
export function SheetHeader({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('border-line-2', className)}>{children}</div>
}
export function SheetTitle({ children }: { children: ReactNode }) {
  return <h2 className="font-title text-[1.125rem] font-bold">{children}</h2>
}

/** Messages brefs en bas de l'écran (comme sonner dans PaceApp) */
function show(text: string, tone: 'info' | 'success' | 'error') {
  const el = document.createElement('div')
  el.setAttribute('role', tone === 'error' ? 'alert' : 'status')
  el.className = cx(
    'fixed bottom-6 left-1/2 z-[200] -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[0.8125rem] font-medium text-white shadow-lg',
    tone === 'error' ? 'bg-bad' : tone === 'success' ? 'bg-good' : 'bg-ink',
  )
  el.textContent = text
  document.body.appendChild(el)
  window.setTimeout(() => el.remove(), 2600)
}
export const toast = {
  info: (text: string) => show(text, 'info'),
  success: (text: string) => show(text, 'success'),
  error: (text: string, _opts?: unknown) => show(text, 'error'),
}
