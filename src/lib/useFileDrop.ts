import { useEffect, useRef, useState, type DragEvent } from 'react'

const hasFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')

/** Zone de dépôt : le survol des éléments internes ne fait pas clignoter le repère */
export function useFileDrop(onFiles: ((files: File[]) => void) | undefined) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  if (!onFiles) return { over: false, props: {} }
  const props = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current++
      setOver(true)
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (!depth.current) setOver(false)
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      depth.current = 0
      setOver(false)
      const files = [...e.dataTransfer.files]
      if (files.length) onFiles(files)
    },
  }
  return { over, props }
}

/** Un fichier lâché à côté d'une zone ne doit pas remplacer la page. Renvoie vrai pendant qu'on fait glisser un fichier. */
export function useFileDragGuard() {
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const over = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return
      if (!e.defaultPrevented) {
        e.preventDefault()
        e.dataTransfer!.dropEffect = 'none'
      }
      setDragging(true)
      if (t) clearTimeout(t)
      t = setTimeout(() => setDragging(false), 400)
    }
    const drop = (e: globalThis.DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
      setDragging(false)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop, true)
    return () => {
      if (t) clearTimeout(t)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop, true)
    }
  }, [])
  return dragging
}
