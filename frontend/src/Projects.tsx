import { useEffect, useRef, useState } from 'react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Button } from '@/components/ui/button'
import {
  FolderOpen, Plus, Trash2, Edit2, Check, X,
  ChevronRight, FileText, Clock, LayoutList,
  ArrowRight, RefreshCw, Loader2,
} from 'lucide-react'

type Project = {
  id: number
  name: string
  source_lang: string
  target_lang: string
  status: string
  unit_count: number
  confirmed_unit_count: number
  translated_unit_count: number
  created_at: string
}

type Doc = {
  id: number
  type: string
  filename: string
  char_count: number
  imported_at: string | null
}

type LogEntry = {
  id: number
  entity_type: string
  entity_id: number
  action: string
  payload_json: string
  created_at: string
}

const LANG: Record<string, string> = {
  en: 'English', zh: '中文', ja: '日語', ko: '한국어', de: 'Deutsch', fr: 'Français',
}

const ACTION_ZH: Record<string, string> = {
  create_project: '创建项目',
  import_text_document: '导入文档',
  import_structured_pairs: '导入表格数据',
  split_units: '切分单元',
  translate_unit: '翻译单元',
  confirm_unit: '确认单元',
  edit_unit: '编辑单元',
  delete_unit: '删除单元',
  merge_units_list: '合并单元',
  split_unit: '切分单元',
  llm_recompose_units: 'AI 智能重组',
  set_translator_config: '更新 AI 配置',
  set_prompt: '设置提示词',
  rename_project: '重命名项目',
}

const ENTITY_COLOR: Record<string, string> = {
  project: 'bg-blue-50 text-blue-600',
  unit: 'bg-violet-50 text-violet-600',
  prompt: 'bg-amber-50 text-amber-600',
  translator_config: 'bg-emerald-50 text-emerald-600',
}

const LANGS = [
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'ja', label: '日語' },
  { value: 'ko', label: '한국어' },
  { value: 'de', label: 'Deutsch' },
  { value: 'fr', label: 'Français' },
]

function tryParsePayload(json: string): string {
  try {
    const obj = JSON.parse(json)
    const keys = Object.keys(obj).filter(k => k !== 'api_key')
    if (!keys.length) return ''
    return keys.slice(0, 3).map(k => {
      const v = obj[k]
      const str = typeof v === 'string' ? v.slice(0, 40) : JSON.stringify(v).slice(0, 40)
      return `${k}: ${str}`
    }).join('  ·  ')
  } catch { return json.slice(0, 80) }
}

async function api<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '请求失败')
  return data as T
}

function fmtTime(iso: string | null) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function fmtNum(n: number) {
  return n.toLocaleString()
}

function progressPct(confirmed: number, total: number) {
  if (!total) return 0
  return Math.round((confirmed / total) * 100)
}

interface Props {
  projectId: number | null
  setProjectId: (id: number) => void
  navigateTo: (page: 'import' | 'translate') => void
}

export default function Projects({ projectId: activeProjectId, setProjectId, navigateTo }: Props) {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [docs, setDocs] = useState<Doc[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Rename state
  const [renaming, setRenaming] = useState(false)
  const [renameVal, setRenameVal] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  // Delete confirm
  const [confirmDelete, setConfirmDelete] = useState(false)

  // New project form
  const [showNewForm, setShowNewForm] = useState(false)
  const [newName, setNewName] = useState('我的翻译项目')
  const [newSrc, setNewSrc] = useState('en')
  const [newTgt, setNewTgt] = useState('zh')
  const [creating, setCreating] = useState(false)

  const selected = projects.find(p => p.id === selectedId) ?? null

  async function fetchProjects() {
    setBusy(true)
    try {
      const data = await api<{ projects: Project[] }>('/api/projects')
      setProjects(data.projects)
      if (!selectedId && data.projects.length) setSelectedId(data.projects[0].id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function fetchDetails(pid: number) {
    const [docsData, logsData] = await Promise.all([
      api<{ documents: Doc[] }>(`/api/projects/${pid}/documents`),
      api<{ logs: LogEntry[] }>(`/api/projects/${pid}/audit-log`),
    ])
    setDocs(docsData.documents)
    setLogs(logsData.logs)
  }

  useEffect(() => { fetchProjects() }, [])

  useEffect(() => {
    if (selectedId) fetchDetails(selectedId).catch(() => {})
  }, [selectedId])

  useEffect(() => {
    if (renaming && renameInputRef.current) renameInputRef.current.focus()
  }, [renaming])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(null), 4000)
    return () => clearTimeout(t)
  }, [error])

  async function handleRename() {
    if (!selected || !renameVal.trim()) return
    try {
      const out = await api<Project>(`/api/projects/${selected.id}/rename`, 'POST', { name: renameVal.trim() })
      setProjects(ps => ps.map(p => p.id === out.id ? { ...p, name: out.name } : p))
      setRenaming(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  async function handleDelete() {
    if (!selected) return
    try {
      await api(`/api/projects/${selected.id}/delete`, 'POST', {})
      const remaining = projects.filter(p => p.id !== selected.id)
      setProjects(remaining)
      setSelectedId(remaining.length ? remaining[0].id : null)
      setConfirmDelete(false)
      if (activeProjectId === selected.id) setProjectId(remaining.length ? remaining[0].id : 0)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  async function handleCreate() {
    if (!newName.trim()) return
    setCreating(true)
    try {
      const data = await api<{ project_id: number }>('/api/projects', 'POST', {
        name: newName.trim(), source_lang: newSrc, target_lang: newTgt,
      })
      await fetchProjects()
      setSelectedId(data.project_id)
      setShowNewForm(false)
      setNewName('我的翻译项目')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setCreating(false) }
  }

  function handleSwitch(pid: number) {
    setProjectId(pid)
    navigateTo('import')
  }

  function tryParsePayload(json: string) {
    try {
      const obj = JSON.parse(json)
      const keys = Object.keys(obj).filter(k => k !== 'api_key')
      if (!keys.length) return ''
      return keys.slice(0, 3).map(k => {
        const v = obj[k]
        const str = typeof v === 'string' ? v.slice(0, 30) : JSON.stringify(v).slice(0, 30)
        return `${k}: ${str}`
      }).join('  ·  ')
    } catch { return json.slice(0, 60) }
  }

  return (
    <div className="h-full flex flex-col bg-stone-50">
      <div className="flex-1 grid grid-cols-[300px_1fr] overflow-hidden">

        {/* Left — Project List */}
        <aside className="flex flex-col border-r border-stone-200 bg-white overflow-hidden">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-4 py-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
              项目列表 {projects.length > 0 && `(${projects.length})`}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={fetchProjects}
                disabled={busy}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-600 disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              </button>
              <button
                onClick={() => setShowNewForm(v => !v)}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  showNewForm ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                <Plus className="h-3 w-3" />新建
              </button>
            </div>
          </div>

          {/* New project form */}
          {showNewForm && (
            <div className="shrink-0 border-b border-stone-100 bg-stone-50 px-4 py-3 space-y-2">
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="项目名称"
                className="w-full rounded-md border border-stone-200 bg-white px-3 py-1.5 text-sm focus:border-stone-400 focus:outline-none"
                onKeyDown={e => e.key === 'Enter' && handleCreate()}
              />
              <div className="grid grid-cols-2 gap-2">
                <select value={newSrc} onChange={e => setNewSrc(e.target.value)}
                  className="rounded-md border border-stone-200 bg-white px-2 py-1.5 text-xs">
                  {LANGS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
                <select value={newTgt} onChange={e => setNewTgt(e.target.value)}
                  className="rounded-md border border-stone-200 bg-white px-2 py-1.5 text-xs">
                  {LANGS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" disabled={creating || !newName.trim()}
                  className="flex-1 h-7 text-xs bg-stone-900 text-white"
                  onClick={handleCreate}>
                  {creating ? <Loader2 className="h-3 w-3 animate-spin" /> : '创建项目'}
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs"
                  onClick={() => setShowNewForm(false)}>取消</Button>
              </div>
            </div>
          )}

          {/* List */}
          <ScrollArea className="flex-1">
            <div className="p-2 space-y-1">
              {projects.length === 0 && !busy && (
                <div className="py-12 text-center">
                  <FolderOpen className="mx-auto mb-2 h-8 w-8 text-stone-200" />
                  <p className="text-xs text-stone-400">暂无项目</p>
                  <p className="text-[11px] text-stone-300 mt-1">点击「新建」创建第一个项目</p>
                </div>
              )}
              {projects.map(p => {
                const pct = progressPct(p.confirmed_unit_count, p.unit_count)
                const isActive = p.id === activeProjectId
                const isSelected = p.id === selectedId
                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    className={`w-full rounded-xl border px-3 py-3 text-left transition-all ${
                      isSelected
                        ? 'border-stone-900 bg-stone-900 shadow-sm'
                        : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <span className={`text-[12px] font-semibold leading-tight truncate ${isSelected ? 'text-white' : 'text-stone-800'}`}>
                        {p.name}
                      </span>
                      {isActive && (
                        <span className={`shrink-0 rounded-full px-1.5 py-px text-[9px] font-bold ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'
                        }`}>活跃</span>
                      )}
                    </div>
                    <p className={`text-[10px] mb-2 ${isSelected ? 'text-stone-400' : 'text-stone-400'}`}>
                      {LANG[p.source_lang] ?? p.source_lang} → {LANG[p.target_lang] ?? p.target_lang}
                      {' · '}#{p.id}
                    </p>
                    {p.unit_count > 0 && (
                      <>
                        <div className={`h-1 rounded-full overflow-hidden mb-1 ${isSelected ? 'bg-white/20' : 'bg-stone-100'}`}>
                          <div
                            className={`h-full rounded-full transition-all ${isSelected ? 'bg-emerald-400' : 'bg-emerald-500'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className={`text-[10px] ${isSelected ? 'text-stone-400' : 'text-stone-400'}`}>
                          {p.confirmed_unit_count}/{p.unit_count} 单元已确认 · {pct}%
                        </p>
                      </>
                    )}
                    {p.unit_count === 0 && (
                      <p className={`text-[10px] ${isSelected ? 'text-stone-500' : 'text-stone-300'}`}>尚未导入内容</p>
                    )}
                  </button>
                )
              })}
            </div>
          </ScrollArea>
        </aside>

        {/* Right — Project Details */}
        {!selected ? (
          <div className="flex items-center justify-center text-stone-300">
            <div className="text-center">
              <FolderOpen className="mx-auto mb-3 h-12 w-12 opacity-30" />
              <p className="text-sm">从左侧选择一个项目</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col overflow-hidden">
            <ScrollArea className="flex-1">
              <div className="max-w-3xl mx-auto px-8 py-6 space-y-8">

                {/* Project Header */}
                <div>
                  <div className="flex items-start justify-between gap-4 mb-1">
                    {/* Name / Rename */}
                    {renaming ? (
                      <div className="flex items-center gap-2 flex-1">
                        <input
                          ref={renameInputRef}
                          value={renameVal}
                          onChange={e => setRenameVal(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') handleRename()
                            if (e.key === 'Escape') setRenaming(false)
                          }}
                          className="flex-1 rounded-lg border border-stone-300 px-3 py-1.5 text-lg font-semibold text-stone-900 focus:border-stone-600 focus:outline-none"
                        />
                        <button onClick={handleRename}
                          className="rounded-md bg-stone-900 p-1.5 text-white hover:bg-stone-800">
                          <Check className="h-4 w-4" />
                        </button>
                        <button onClick={() => setRenaming(false)}
                          className="rounded-md border border-stone-200 p-1.5 text-stone-500 hover:bg-stone-100">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <h1 className="text-xl font-bold text-stone-900 truncate">{selected.name}</h1>
                        <button
                          onClick={() => { setRenaming(true); setRenameVal(selected.name) }}
                          className="shrink-0 rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-600"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Action buttons */}
                    {!renaming && (
                      <div className="flex shrink-0 items-center gap-2">
                        {/* Switch */}
                        <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs"
                          onClick={() => handleSwitch(selected.id)}>
                          <ArrowRight className="h-3.5 w-3.5" />
                          {activeProjectId === selected.id ? '继续此项目' : '切换到此项目'}
                        </Button>

                        {/* Delete */}
                        {confirmDelete ? (
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-red-600 font-medium">确认删除？</span>
                            <button onClick={handleDelete}
                              className="rounded-md bg-red-600 px-2 py-1 text-[11px] text-white hover:bg-red-700">确认</button>
                            <button onClick={() => setConfirmDelete(false)}
                              className="rounded-md border px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100">取消</button>
                          </div>
                        ) : (
                          <button onClick={() => setConfirmDelete(true)}
                            className="rounded-md border border-stone-200 p-1.5 text-stone-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 transition-colors">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Meta */}
                  <div className="flex items-center gap-3 text-xs text-stone-400 mt-1">
                    <span>#{selected.id}</span>
                    <span>·</span>
                    <span>{LANG[selected.source_lang] ?? selected.source_lang} → {LANG[selected.target_lang] ?? selected.target_lang}</span>
                    <span>·</span>
                    <span>创建于 {fmtTime(selected.created_at)}</span>
                    {activeProjectId === selected.id && (
                      <>
                        <span>·</span>
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 font-medium">当前活跃项目</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Progress */}
                <section>
                  <h2 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <LayoutList className="h-3.5 w-3.5" />翻译进度
                  </h2>
                  {selected.unit_count === 0 ? (
                    <p className="text-sm text-stone-400">尚未切分翻译单元</p>
                  ) : (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-4 text-sm">
                          <span className="flex items-center gap-1.5 text-emerald-700">
                            <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block" />
                            已确认 {selected.confirmed_unit_count}
                          </span>
                          <span className="flex items-center gap-1.5 text-blue-600">
                            <span className="h-2 w-2 rounded-full bg-blue-400 inline-block" />
                            已翻译 {selected.translated_unit_count}
                          </span>
                          <span className="flex items-center gap-1.5 text-stone-400">
                            <span className="h-2 w-2 rounded-full bg-stone-200 inline-block" />
                            未翻译 {selected.unit_count - selected.confirmed_unit_count - selected.translated_unit_count}
                          </span>
                        </div>
                        <span className="text-sm font-semibold text-stone-700">
                          {progressPct(selected.confirmed_unit_count, selected.unit_count)}%
                        </span>
                      </div>
                      {/* Stacked progress bar */}
                      <div className="h-2.5 w-full rounded-full bg-stone-100 overflow-hidden flex">
                        <div className="h-full bg-emerald-500 transition-all"
                          style={{ width: `${(selected.confirmed_unit_count / selected.unit_count) * 100}%` }} />
                        <div className="h-full bg-blue-400 transition-all"
                          style={{ width: `${(selected.translated_unit_count / selected.unit_count) * 100}%` }} />
                      </div>
                      <p className="mt-1.5 text-[11px] text-stone-400">共 {selected.unit_count} 个翻译单元</p>
                    </div>
                  )}
                </section>

                {/* Documents */}
                <section>
                  <h2 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <FileText className="h-3.5 w-3.5" />导入文件
                  </h2>
                  {docs.length === 0 ? (
                    <p className="text-sm text-stone-400">尚未导入文件</p>
                  ) : (
                    <div className="rounded-xl border border-stone-200 overflow-hidden">
                      {docs.map((doc, i) => (
                        <div key={doc.id} className={`flex items-center gap-3 px-4 py-3 ${i < docs.length - 1 ? 'border-b border-stone-100' : ''}`}>
                          <div className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100">
                            <FileText className="h-4 w-4 text-stone-500" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-stone-800 truncate">{doc.filename}</p>
                            <p className="text-[11px] text-stone-400">
                              {doc.char_count ? `${fmtNum(doc.char_count)} 字符` : '—'}
                              {doc.imported_at && ` · ${fmtTime(doc.imported_at)}`}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-md bg-stone-100 px-2 py-0.5 text-[10px] text-stone-500 font-medium">
                            {doc.type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Audit Log */}
                <section>
                  <h2 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <Clock className="h-3.5 w-3.5" />操作记录
                    <span className="ml-auto text-[10px] font-normal normal-case">最近 {logs.length} 条</span>
                  </h2>
                  {logs.length === 0 ? (
                    <p className="text-sm text-stone-400">暂无操作记录</p>
                  ) : (
                    <div className="space-y-px">
                      {logs.map(log => {
                        const payload = tryParsePayload(log.payload_json)
                        const entityColor = ENTITY_COLOR[log.entity_type] ?? 'bg-stone-100 text-stone-500'
                        const timeStr = log.created_at
                          ? new Date(log.created_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                          : ''
                        return (
                          <div key={log.id} className="flex items-start gap-3 rounded-lg px-3 py-2 hover:bg-stone-50">
                            <span className="shrink-0 mt-px font-mono text-[10px] text-stone-400 w-16">{timeStr}</span>
                            <span className={`shrink-0 mt-px rounded px-1.5 py-px text-[9px] font-bold uppercase ${entityColor}`}>
                              {log.entity_type}
                            </span>
                            <div className="flex-1 min-w-0">
                              <span className="text-xs font-medium text-stone-700">
                                {ACTION_ZH[log.action] ?? log.action}
                              </span>
                              {payload && (
                                <p className="truncate text-[10px] text-stone-400 mt-px">{payload}</p>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              </div>
            </ScrollArea>
          </div>
        )}
      </div>

      {/* Error toast */}
      {error && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center">
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 shadow-lg">
            {error}
          </div>
        </div>
      )}
    </div>
  )
}
