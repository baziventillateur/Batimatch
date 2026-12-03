import { useEffect, useRef, useState } from 'react'
import { FolderUp, Paperclip, X } from 'lucide-react'
import { fmtSize } from '../lib/files'
import { filesFromDrop, filesFromInput } from '../lib/uploads'
import { Button, IconButton, cx } from './ui'

/** Pièces choisies à la création d'un lot : elles partent une fois le lot créé */
export function PendingFiles({ files, onChange }: { files: { file: File; folder: string }[]; onChange: (f: { file: File; folder: string }[]) => void }) {
  const [over, setOver] = useState(false)
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    dirRef.current?.setAttribute('webkitdirectory', '')
  }, [])
  const total = files.reduce((s, f) => s + f.file.size, 0)

  return (
    <div className="grid gap-1.5">
      <span className="text-[0.875rem] font-medium">Dossier de consultation <span className="font-normal text-ink-3">(facultatif)</span></span>
      <div
        className={cx('flex flex-wrap items-center gap-2 rounded-md border-2 border-dashed px-3 py-2.5', over ? 'border-plan bg-plan-soft' : 'border-line')}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={async (e) => {
          e.preventDefault()
          setOver(false)
          onChange([...files, ...(await filesFromDrop(e.dataTransfer))])
        }}
      >
        <Button size="sm" icon={<Paperclip size={15} />} onClick={() => filesRef.current?.click()}>
          Joindre des fichiers
        </Button>
        <Button size="sm" variant="ghost" icon={<FolderUp size={15} />} onClick={() => dirRef.current?.click()}>
          Un dossier
        </Button>
        <span className="text-[0.8125rem] text-ink-3">ou glissez-les ici</span>
        <input ref={filesRef} type="file" multiple className="hidden" onChange={(e) => (onChange([...files, ...filesFromInput(e.target.files).map((x) => ({ ...x, folder: '' }))]), (e.target.value = ''))} />
        <input ref={dirRef} type="file" multiple className="hidden" onChange={(e) => (onChange([...files, ...filesFromInput(e.target.files)]), (e.target.value = ''))} />
      </div>
      {files.length > 0 && (
        <ul className="max-h-36 overflow-auto rounded-md border border-line-2 text-[0.8125rem]">
          {files.map((f, i) => (
            <li key={`${f.folder}/${f.file.name}-${i}`} className="flex items-center gap-2 py-0.5 pr-1 pl-2.5">
              <span className="min-w-0 flex-1 truncate">{[f.folder, f.file.name].filter(Boolean).join('/')}</span>
              <span className="num shrink-0 text-ink-3">{fmtSize(f.file.size)}</span>
              <IconButton label={`Retirer ${f.file.name}`} className="size-7" onClick={() => onChange(files.filter((_, j) => j !== i))}>
                <X size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <span className="text-[0.75rem] text-ink-3">
        {files.length ? `${files.length} fichier${files.length > 1 ? 's' : ''}, ${fmtSize(total)} : envoi après la création du lot, visible des seules entreprises acceptées sur ce lot.` : 'Plans, CCTP, notices : visibles des seules entreprises acceptées sur ce lot.'}
      </span>
    </div>
  )
}
