import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  FileText, RefreshCw, CheckCircle2, Sparkles,
  ChevronRight, Loader2, BookOpen,
  Settings, Eye, EyeOff, Zap, KeyRound, ChevronDown, ChevronUp,
  Scissors, Merge, Trash2, WandSparkles,
} from 'lucide-react'

type Unit = {
  id: number
  seq: number
  title: string
  status: string
  context_version: number
  tag_check_status: string
  previous_unit_summary?: string | null
}

type Project = {
  id: number
  name: string
  status: string
  unit_count: number
  confirmed_unit_count: number
}

type TxConfig = {
  provider: string
  model: string
  api_base: string
  api_key_env: string
  has_api_key: boolean
  temperature: number
  enabled: number
}

type ContextMenu = {
  x: number
  y: number
  unitId: number
}

const PROVIDER_PRESETS = {
  moonshot: { provider: 'moonshot', api_base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-32k' },
  openai:   { provider: 'openai',   api_base: 'https://api.openai.com/v1',  model: 'gpt-4o-mini' },
}

const MOONSHOT_MODELS = ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k']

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

const STATUS_ZH: Record<string, string> = {
  not_started: '未翻译',
  translated: '已翻译',
  confirmed: '已确认',
  needs_sync: '需同步',
  needs_review: '需审阅',
}

function statusStyle(status: string) {
  if (status === 'confirmed') return 'bg-emerald-50 text-emerald-700 border border-emerald-200'
  if (status === 'needs_sync') return 'bg-amber-50 text-amber-700 border border-amber-200'
  if (status === 'translated') return 'bg-blue-50 text-blue-700 border border-blue-200'
  if (status === 'needs_review') return 'bg-orange-50 text-orange-700 border border-orange-200'
  return 'bg-stone-100 text-stone-500 border border-stone-200'
}

const STEPS = ['创建项目', '导入', '切分', '确认策略', '逐单元翻译']

interface Props {
  projectId: number | null
  setProjectId: (id: number) => void
}

export default function Translate({ projectId: propProjectId, setProjectId: setSharedProjectId }: Props) {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(propProjectId)

  const [prompt, setPrompt] = useState('请准确翻译，保留所有注释标记。')
  const [units, setUnits] = useState<Unit[]>([])
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null)
  const [sourceText, setSourceText] = useState('')
  const [targetText, setTargetText] = useState('')

  const [txConfig, setTxConfig] = useState<TxConfig | null>(null)
  const [cfgProvider, setCfgProvider] = useState<'moonshot' | 'openai' | 'custom'>('moonshot')
  const [cfgApiKey, setCfgApiKey] = useState('')
  const [cfgModel, setCfgModel] = useState('moonshot-v1-32k')
  const [cfgApiBase, setCfgApiBase] = useState('https://api.moonshot.cn/v1')
  const [cfgEnabled, setCfgEnabled] = useState(false)
  const [showKeyText, setShowKeyText] = useState(false)

  const [strategyConfirmed, setStrategyConfirmed] = useState(false)

  const [log, setLog] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [lastError, setLastError] = useState<string | null>(null)

  // Segment editing
  const [editMode, setEditMode] = useState(false)
  const [selectedUnitIds, setSelectedUnitIds] = useState<Set<number>>(new Set())

  // Context menu
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null)
  const contextMenuRef = useRef<HTMLDivElement>(null)

  const [expandedPanels, setExpandedPanels] = useState({
    apiConfig: false,
    strategy: true,
    unitInfo: false,
    logs: false,
  })

  const togglePanel = (panel: keyof typeof expandedPanels) => {
    setExpandedPanels(p => ({ ...p, [panel]: !p[panel] }))
  }

  const selectedUnit = useMemo(() => units.find((u) => u.id === selectedUnitId) || null, [units, selectedUnitId])
  const confirmedCount = useMemo(() => units.filter((u) => u.status === 'confirmed').length, [units])

  const ctxUnit = contextMenu ? units.find(u => u.id === contextMenu.unitId) : null
  const ctxIdx = ctxUnit ? units.findIndex(u => u.id === contextMenu?.unitId) : -1
  const ctxPrevUnit = ctxIdx > 0 ? units[ctxIdx - 1] : null
  const ctxNextUnit = ctxIdx >= 0 && ctxIdx < units.length - 1 ? units[ctxIdx + 1] : null

  // Infer strategyConfirmed from unit statuses
  useEffect(() => {
    if (units.some(u => u.status !== 'not_started')) {
      setStrategyConfirmed(true)
    }
  }, [units])

  // Sync projectId from parent
  useEffect(() => {
    if (propProjectId && propProjectId !== projectId) {
      setProjectId(propProjectId)
    }
  }, [propProjectId])

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return
    function onMouseDown(e: MouseEvent) {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [contextMenu])

  function appendLog(title: string, payload: unknown) {
    setLog((l) => [`[${new Date().toLocaleTimeString()}] ${title}\n${JSON.stringify(payload, null, 2)}`, ...l].slice(0, 80))
  }

  function updateProjectId(id: number) {
    setProjectId(id)
    setSharedProjectId(id)
  }

  async function refreshProjects() {
    const data = await api<{ projects: Project[] }>('/api/projects')
    setProjects(data.projects)
    if (!projectId && data.projects.length) {
      const first = data.projects[0]
      updateProjectId(first.id)
    }
  }

  async function refreshUnits(pid = projectId) {
    if (!pid) return
    const data = await api<{ units: Unit[] }>(`/api/projects/${pid}/units`)
    setUnits(data.units)
    if (!selectedUnitId && data.units.length) setSelectedUnitId(data.units[0].id)
  }

  async function loadUnitDetail(unitId: number) {
    if (!projectId) return
    const unit = await api<{ source_text: string; target_text?: string }>(`/api/projects/${projectId}/units/${unitId}`)
    setSourceText(unit.source_text || '')
    setTargetText(unit.target_text || '')
  }

  async function loadTranslatorConfig(pid: number) {
    const data = await api<TxConfig>(`/api/projects/${pid}/translator-config`)
    setTxConfig(data)
    setCfgProvider(
      data.provider === 'moonshot' ? 'moonshot'
        : data.provider === 'openai' ? 'openai'
        : 'custom'
    )
    setCfgModel(data.model)
    setCfgApiBase(data.api_base)
    setCfgEnabled(data.enabled === 1)
    setCfgApiKey('')
  }

  function goToNextUnit() {
    if (!selectedUnitId) return
    const idx = units.findIndex((u) => u.id === selectedUnitId)
    if (idx >= 0 && idx < units.length - 1) setSelectedUnitId(units[idx + 1].id)
  }

  function toggleSelectUnit(uid: number) {
    setSelectedUnitIds(prev => {
      const next = new Set(prev)
      next.has(uid) ? next.delete(uid) : next.add(uid)
      return next
    })
  }

  useEffect(() => {
    refreshProjects().catch((e) => appendLog('初始化失败', e.message))
  }, [])

  useEffect(() => {
    if (projectId) {
      refreshUnits(projectId).catch((e) => appendLog('刷新单元失败', e.message))
      loadTranslatorConfig(projectId).catch((e) => appendLog('加载 API 配置失败', e.message))
    }
  }, [projectId])

  useEffect(() => {
    if (selectedUnitId) loadUnitDetail(selectedUnitId).catch((e) => appendLog('加载单元失败', e.message))
  }, [selectedUnitId])

  useEffect(() => {
    if (!lastError) return
    const t = setTimeout(() => setLastError(null), 5000)
    return () => clearTimeout(t)
  }, [lastError])

  async function run<T>(action: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true)
    setLastError(null)
    try {
      const out = await fn()
      appendLog(action, out)
      return out
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      appendLog(`${action} 失败`, msg)
      setLastError(`[${action}] ${msg}`)
    } finally {
      setBusy(false)
    }
  }

  // ── Segment management handlers ──────────────────────────────────────

  async function handleSplitUnit(unitId: number) {
    setContextMenu(null)
    const out = await run('切分单元', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api<{ created_unit_ids: number[] }>(`/api/projects/${projectId}/units/${unitId}/split`, 'POST', {})
    })
    if (out) {
      await refreshUnits(projectId ?? undefined)
      if (out.created_unit_ids.length > 0) setSelectedUnitId(out.created_unit_ids[0])
    }
  }

  async function handleMergeWithAdjacent(unitId: number, adjacentId: number) {
    setContextMenu(null)
    const out = await run('合并单元', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api<{ merged_unit_id: number }>(`/api/projects/${projectId}/units/merge`, 'POST', {
        unit_ids: [unitId, adjacentId],
      })
    })
    if (out) {
      await refreshUnits(projectId ?? undefined)
      setSelectedUnitId(out.merged_unit_id)
    }
  }

  async function handleMergeSelected() {
    const ids = [...selectedUnitIds]
    if (ids.length < 2) return
    const out = await run('合并选中单元', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api<{ merged_unit_id: number }>(`/api/projects/${projectId}/units/merge`, 'POST', {
        unit_ids: ids,
      })
    })
    if (out) {
      setSelectedUnitIds(new Set())
      await refreshUnits(projectId ?? undefined)
      setSelectedUnitId(out.merged_unit_id)
    }
  }

  async function handleLlmRecomposeSelected() {
    if (selectedUnitIds.size < 1) return
    // Sort selected IDs by their seq order
    const ids = units
      .filter(u => selectedUnitIds.has(u.id))
      .map(u => u.id)
    if (ids.length === 0) return
    const anchorId = ids[0]
    const out = await run('AI 智能分段', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api<{ created_unit_ids: number[] }>(
        `/api/projects/${projectId}/units/${anchorId}/llm-recompose`,
        'POST',
        { unit_ids: ids },
      )
    })
    if (out) {
      setSelectedUnitIds(new Set())
      await refreshUnits(projectId ?? undefined)
      if (out.created_unit_ids.length > 0) setSelectedUnitId(out.created_unit_ids[0])
    }
  }

  async function handleDeleteUnit(unitId: number) {
    setContextMenu(null)
    const out = await run('删除单元', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api(`/api/projects/${projectId}/units/${unitId}/delete`, 'POST', {})
    })
    if (out) {
      if (selectedUnitId === unitId) setSelectedUnitId(null)
      await refreshUnits(projectId ?? undefined)
    }
  }

  async function handleLlmRecompose(unitId: number) {
    setContextMenu(null)
    // collect: prev unit (if exists) + current + next unit (if exists)
    const idx = units.findIndex(u => u.id === unitId)
    const ids: number[] = []
    if (idx > 0) ids.push(units[idx - 1].id)
    ids.push(unitId)
    if (idx < units.length - 1) ids.push(units[idx + 1].id)
    const out = await run('AI 智能重组', async () => {
      if (!projectId) throw new Error('未选择项目')
      return api<{ created_unit_ids: number[] }>(`/api/projects/${projectId}/units/${unitId}/llm-recompose`, 'POST', {
        unit_ids: ids,
      })
    })
    if (out) {
      await refreshUnits(projectId ?? undefined)
      if (out.created_unit_ids.length > 0) setSelectedUnitId(out.created_unit_ids[0])
    }
  }

  // ─────────────────────────────────────────────────────────────────────

  return (
    <div className="h-full flex flex-col bg-stone-50">
      {/* Sub-header */}
      <header className="shrink-0 flex h-11 items-center gap-3 border-b border-stone-200 bg-white/95 px-5 backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold tracking-tight text-stone-900">翻译工作台</span>
        </div>
        <div className="h-4 w-px bg-stone-200" />
        <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500">
          {projectId ? `项目 #${projectId}` : '未选择项目'}
        </span>
        {units.length > 0 && (
          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
            已确认 {confirmedCount}/{units.length}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={busy}
            className="h-7 gap-1.5 text-xs text-stone-500 hover:text-stone-900"
            onClick={() => run('刷新', refreshProjects)}>
            <RefreshCw className="h-3 w-3" />刷新
          </Button>
        </div>
      </header>

      <main className="grid flex-1 grid-cols-[280px_1fr_320px] overflow-hidden">
        {/* Left Sidebar - Units */}
        <aside className="flex flex-col border-r border-stone-200 bg-white overflow-y-auto">
          {/* Step Indicator */}
          <div className="shrink-0 border-b border-stone-100 bg-stone-50 px-3 py-3">
            <div className="flex items-center gap-1">
              {STEPS.map((label, i) => (
                <div key={i} className="flex items-center">
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                      i === 4 ? 'bg-stone-900 text-white' : 'bg-stone-200 text-stone-500'
                    }`}
                    title={label}
                  >
                    {i + 1}
                  </div>
                  {i < STEPS.length - 1 && (
                    <ChevronRight className="h-3 w-3 text-stone-300" />
                  )}
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-stone-400">当前：⑤ 逐单元翻译</p>
          </div>

          {/* Units Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">翻译单元</span>
              {units.length > 0 && (
                <span className="text-[10px] text-stone-500">
                  <span className="font-semibold text-emerald-600">{confirmedCount}</span>
                  /{units.length}
                </span>
              )}
            </div>
            {units.length > 0 && (
              <button
                onClick={() => { setEditMode(v => !v); setSelectedUnitIds(new Set()) }}
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  editMode
                    ? 'bg-stone-900 text-white'
                    : 'bg-stone-100 text-stone-500 hover:bg-stone-200'
                }`}
              >
                {editMode ? '退出编辑' : '编辑分段'}
              </button>
            )}
          </div>

          {/* Multi-select action bar */}
          {editMode && selectedUnitIds.size >= 1 && (
            <div className="shrink-0 border-b border-stone-100 px-2 py-2 space-y-1.5">
              <p className="text-center text-[10px] text-stone-400">已选 {selectedUnitIds.size} 个文本块</p>
              <button
                disabled={busy || selectedUnitIds.size < 2}
                onClick={handleMergeSelected}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
              >
                <Merge className="h-3 w-3" />
                合并为一个文本块
              </button>
              <button
                disabled={busy}
                onClick={handleLlmRecomposeSelected}
                className="flex w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-violet-700 disabled:opacity-50"
              >
                <WandSparkles className="h-3 w-3" />
                AI 智能分段
              </button>
            </div>
          )}

          {/* Units List */}
          <div className="flex-1 p-2">
            {units.length === 0 ? (
              <div className="py-10 text-center">
                <BookOpen className="mx-auto mb-2.5 h-7 w-7 text-stone-300" />
                <p className="text-[12px] font-medium text-stone-400">暂无翻译单元</p>
                <p className="mt-0.5 text-[11px] text-stone-300">请先在「导入与清洗」页面完成切分</p>
              </div>
            ) : (
              units.map((u) => (
                <div key={u.id} className="mb-1 flex items-start gap-1">
                  {/* Edit mode checkbox */}
                  {editMode && (
                    <button
                      onClick={() => toggleSelectUnit(u.id)}
                      className={`mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors ${
                        selectedUnitIds.has(u.id)
                          ? 'border-stone-900 bg-stone-900'
                          : 'border-stone-300 bg-white hover:border-stone-500'
                      }`}
                    >
                      {selectedUnitIds.has(u.id) && (
                        <span className="text-[8px] font-bold text-white leading-none">✓</span>
                      )}
                    </button>
                  )}

                  {/* Unit card */}
                  <button
                    onClick={() => setSelectedUnitId(u.id)}
                    onContextMenu={e => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, unitId: u.id }) }}
                    className={`flex-1 rounded-md border px-2.5 py-2 text-left transition-all
                      ${selectedUnitId === u.id
                        ? 'border-stone-900 bg-stone-900 shadow-sm'
                        : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'}`}
                  >
                    <div className="mb-0.5 flex items-start justify-between gap-1">
                      <span className={`truncate text-[11px] font-medium leading-tight ${selectedUnitId === u.id ? 'text-white' : 'text-stone-800'}`}>
                        {u.title || `单元 ${u.seq}`}
                      </span>
                      <span className={`shrink-0 rounded px-1.5 py-px text-[9px] font-medium leading-tight
                        ${selectedUnitId === u.id ? 'bg-white/20 text-white' : statusStyle(u.status)}`}>
                        {STATUS_ZH[u.status] ?? u.status}
                      </span>
                    </div>
                    <span className="text-[9px] text-stone-400">
                      #{u.seq} · ID {u.id}
                    </span>
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Center - Translation Workspace */}
        <section className="flex flex-col bg-stone-50 overflow-y-auto">
          {/* Toolbar */}
          <div className="flex shrink-0 items-center gap-3 border-b border-stone-200 bg-white px-4 py-2.5">
            <span className="text-sm font-semibold text-stone-900">工作区</span>
            {selectedUnit ? (
              <>
                <span className="text-stone-300">·</span>
                <span className="max-w-[200px] truncate text-sm text-stone-500">{selectedUnit.title || `单元 ${selectedUnit.seq}`}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusStyle(selectedUnit.status)}`}>
                  {STATUS_ZH[selectedUnit.status] ?? selectedUnit.status}
                </span>
              </>
            ) : (
              <span className="text-sm text-stone-400">选择一个单元开始翻译</span>
            )}
            <div className="ml-auto flex items-center gap-2">
              {!strategyConfirmed && selectedUnit && (
                <span className="text-[11px] text-amber-600">⚠ 请先在右侧确认翻译策略</span>
              )}
              {/* Split current unit */}
              <Button size="sm" variant="outline" disabled={busy || !selectedUnitId}
                className="h-7 gap-1 text-xs"
                title="按段落边界切分当前单元（在原文中添加空行后切分）"
                onClick={() => selectedUnitId && handleSplitUnit(selectedUnitId)}>
                <Scissors className="h-3 w-3" />切分
              </Button>
              <Button size="sm" variant="outline" disabled={busy || !selectedUnitId}
                className="h-7 text-xs"
                onClick={() => run('保存草稿', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选择单元')
                  return api(`/api/projects/${projectId}/units/${selectedUnitId}/edit`, 'POST', {
                    source: sourceText, target: targetText,
                  })
                })}>保存草稿</Button>
              <Button size="sm" variant="secondary" disabled={busy || !selectedUnitId || !strategyConfirmed}
                title={!strategyConfirmed ? '请先在右侧「翻译策略」面板确认策略' : ''}
                className="h-7 gap-1.5 text-xs"
                onClick={() => run('AI 翻译', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选择单元')
                  const out = await api<{ target_preview: string }>(`/api/projects/${projectId}/units/${selectedUnitId}/translate`, 'POST', {})
                  await loadUnitDetail(selectedUnitId)
                  return out
                })}>
                <Sparkles className="h-3 w-3" />AI 翻译
              </Button>
              <Button size="sm" disabled={busy || !selectedUnitId}
                className="h-7 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                onClick={() => run('确认并继续', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选择单元')
                  const out = await api(`/api/projects/${projectId}/units/${selectedUnitId}/confirm`, 'POST', { mismatch_policy: 'warn_block' })
                  await refreshUnits(projectId)
                  goToNextUnit()
                  return out
                })}>
                <CheckCircle2 className="h-3 w-3" />确认并继续
              </Button>
            </div>
          </div>

          {/* Editor Area */}
          {!selectedUnit ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <FileText className="h-10 w-10 text-stone-300" />
              <p className="text-sm font-medium text-stone-500">未选择单元</p>
              <p className="max-w-xs text-xs leading-relaxed text-stone-400">
                {units.length === 0
                  ? '请先在「导入与清洗」页面完成内容导入和切分'
                  : `从左侧选择 ${units.length} 个单元中的一个开始翻译`}
              </p>
            </div>
          ) : (
            <div className="grid flex-1 grid-cols-2 gap-3 p-3">
              <div className="flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white shadow-sm">
                <div className="shrink-0 border-b border-stone-100 px-4 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">原文</p>
                </div>
                <Textarea value={sourceText} onChange={(e) => setSourceText(e.target.value)}
                  className="flex-1 resize-none rounded-none rounded-b-lg border-0 text-sm leading-7 focus-visible:ring-0" />
              </div>
              <div className="flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white shadow-sm">
                <div className="shrink-0 border-b border-stone-100 px-4 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">译文</p>
                </div>
                <Textarea value={targetText} onChange={(e) => setTargetText(e.target.value)}
                  className="flex-1 resize-none rounded-none rounded-b-lg border-0 text-sm leading-7 focus-visible:ring-0" />
              </div>
            </div>
          )}
        </section>

        {/* Right Sidebar - Collapsible Panels */}
        <aside className="flex flex-col border-l border-stone-200 bg-white overflow-y-auto">

          {/* Panel 1: AI Config */}
          <div className="border-b border-stone-100">
            <button
              className="flex w-full items-center justify-between px-3 py-2.5 text-left hover:bg-stone-50"
              onClick={() => togglePanel('apiConfig')}
            >
              <div className="flex items-center gap-2">
                <Settings className="h-3.5 w-3.5 text-stone-400" />
                <span className="text-[11px] font-semibold text-stone-600">AI 配置</span>
              </div>
              <div className="flex items-center gap-1.5">
                {txConfig && (
                  <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                    cfgEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-500'
                  }`}>
                    {cfgEnabled ? (txConfig.has_api_key ? '已启用' : '缺 Key') : '已关闭'}
                  </span>
                )}
                {expandedPanels.apiConfig ? <ChevronUp className="h-3 w-3 text-stone-400" /> : <ChevronDown className="h-3 w-3 text-stone-400" />}
              </div>
            </button>

            {expandedPanels.apiConfig && (
              <div className="border-t border-stone-100 p-3">
                {/* Enable toggle */}
                <div className="mb-3 flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-3 py-2">
                  <span className="text-xs font-medium text-stone-700">启用 AI 翻译</span>
                  <button
                    type="button"
                    onClick={() => setCfgEnabled(v => !v)}
                    className={`relative h-5 w-9 rounded-full transition-colors ${cfgEnabled ? 'bg-emerald-500' : 'bg-stone-200'}`}
                  >
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-200 ${cfgEnabled ? 'left-4' : 'left-0.5'}`} />
                  </button>
                </div>

                {/* Provider selector */}
                <div className="mb-3 grid grid-cols-3 gap-1">
                  {(['moonshot', 'openai', 'custom'] as const).map(p => (
                    <button key={p}
                      className={`rounded-md border py-1.5 text-[11px] font-medium transition-colors
                        ${cfgProvider === p ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 text-stone-600 hover:border-stone-400'}`}
                      onClick={() => {
                        setCfgProvider(p)
                        if (p !== 'custom') {
                          const preset = PROVIDER_PRESETS[p]
                          setCfgApiBase(preset.api_base)
                          setCfgModel(preset.model)
                        }
                      }}>
                      {p === 'moonshot' ? 'Moonshot' : p === 'openai' ? 'OpenAI' : '自定义'}
                    </button>
                  ))}
                </div>

                {/* API Key input */}
                <div className="relative mb-2">
                  <KeyRound className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-stone-400" />
                  <input
                    type={showKeyText ? 'text' : 'password'}
                    value={cfgApiKey}
                    onChange={e => setCfgApiKey(e.target.value)}
                    placeholder={txConfig?.has_api_key ? 'Key 已保存' : '输入 API Key'}
                    className="w-full rounded-md border border-stone-200 bg-stone-50 py-1.5 pl-7 pr-8 text-xs"
                  />
                  <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400"
                    onClick={() => setShowKeyText(v => !v)}>
                    {showKeyText ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>

                {/* Model selector */}
                {cfgProvider === 'moonshot' ? (
                  <select value={cfgModel} onChange={e => setCfgModel(e.target.value)}
                    className="mb-3 w-full rounded-md border border-stone-200 bg-stone-50 px-2 py-1.5 text-xs">
                    {MOONSHOT_MODELS.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                ) : (
                  <input value={cfgModel} onChange={e => setCfgModel(e.target.value)}
                    className="mb-3 w-full rounded-md border border-stone-200 bg-stone-50 px-2 py-1.5 text-xs"
                    placeholder="模型名称" />
                )}

                <Button size="sm" disabled={busy || !projectId} className="w-full h-7 gap-1 bg-stone-900 text-xs text-white"
                  onClick={() => run('保存 AI 配置', async () => {
                    if (!projectId) throw new Error('未选择项目')
                    const body: Record<string, unknown> = {
                      provider: cfgProvider === 'custom' ? 'openai' : cfgProvider,
                      model: cfgModel, api_base: cfgApiBase, enabled: cfgEnabled,
                    }
                    if (cfgApiKey.trim()) body.api_key = cfgApiKey.trim()
                    const out = await api<TxConfig>(`/api/projects/${projectId}/translator-config`, 'POST', body)
                    setTxConfig(out)
                    setCfgApiKey('')
                    return out
                  })}>
                  <Zap className="h-3 w-3" />保存配置
                </Button>
              </div>
            )}
          </div>

          {/* Panel 2: Translation Strategy */}
          <div className="border-b border-stone-100">
            <button
              className="flex w-full items-center justify-between px-3 py-2.5 text-left hover:bg-stone-50"
              onClick={() => togglePanel('strategy')}
            >
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-stone-400" />
                <span className="text-[11px] font-semibold text-stone-600">翻译策略</span>
              </div>
              <div className="flex items-center gap-1.5">
                {strategyConfirmed && (
                  <span className="rounded px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700">已确认</span>
                )}
                {expandedPanels.strategy ? <ChevronUp className="h-3 w-3 text-stone-400" /> : <ChevronDown className="h-3 w-3 text-stone-400" />}
              </div>
            </button>

            {expandedPanels.strategy && (
              <div className="border-t border-stone-100 p-3">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">提示词</p>
                <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} className="mb-2 h-16 resize-none text-xs" />
                <div className="grid grid-cols-2 gap-1.5 mb-2">
                  <Button size="sm" variant="outline" disabled={busy || !projectId} className="h-7 text-xs"
                    onClick={() => run('设置提示词', async () => {
                      if (!projectId) throw new Error('未选择项目')
                      return api(`/api/projects/${projectId}/prompt`, 'POST', { content: prompt })
                    })}>设置提示词</Button>
                  <Button size="sm" variant="outline" disabled={busy || !projectId} className="h-7 text-xs"
                    onClick={() => run('生成技能', async () => {
                      if (!projectId) throw new Error('未选择项目')
                      return api(`/api/projects/${projectId}/skills/generate`, 'POST', {})
                    })}>生成技能</Button>
                </div>
                <Button size="sm" disabled={busy || !projectId} className="w-full h-7 bg-stone-900 text-xs text-white"
                  onClick={() => run('确认策略', async () => {
                    if (!projectId) throw new Error('未选择项目')
                    const [pd, sd] = await Promise.all([
                      api<{ prompts: Array<{ version: number }> }>(`/api/projects/${projectId}/prompts`),
                      api<{ skills: Array<{ version: number }> }>(`/api/projects/${projectId}/skills`),
                    ])
                    if (!pd.prompts.length) throw new Error('请先设置提示词')
                    if (!sd.skills.length) throw new Error('请先生成技能')
                    const pv = Math.max(...pd.prompts.map(p => p.version))
                    const sv = Math.max(...sd.skills.map(s => s.version))
                    const out = await api(`/api/projects/${projectId}/strategy/confirm`, 'POST', { prompt_version: pv, skills_version: sv })
                    setStrategyConfirmed(true)
                    return out
                  })}>确认策略，开始翻译</Button>
              </div>
            )}
          </div>

          {/* Panel 3: Unit Info */}
          <div className="border-b border-stone-100">
            <button
              className="flex w-full items-center justify-between px-3 py-2.5 text-left hover:bg-stone-50"
              onClick={() => togglePanel('unitInfo')}
            >
              <div className="flex items-center gap-2">
                <FileText className="h-3.5 w-3.5 text-stone-400" />
                <span className="text-[11px] font-semibold text-stone-600">单元信息</span>
              </div>
              {expandedPanels.unitInfo ? <ChevronUp className="h-3 w-3 text-stone-400" /> : <ChevronDown className="h-3 w-3 text-stone-400" />}
            </button>

            {expandedPanels.unitInfo && (
              <div className="border-t border-stone-100 p-3">
                {selectedUnit ? (
                  <div className="space-y-1.5 rounded-lg border border-stone-100 bg-stone-50 p-2.5 font-mono text-[11px]">
                    <div className="flex justify-between"><span className="text-stone-400">ID</span><span>{selectedUnit.id}</span></div>
                    <div className="flex justify-between"><span className="text-stone-400">状态</span><span className={`rounded px-1 ${statusStyle(selectedUnit.status)}`}>{STATUS_ZH[selectedUnit.status]}</span></div>
                    <div className="flex justify-between"><span className="text-stone-400">版本</span><span>v{selectedUnit.context_version}</span></div>
                  </div>
                ) : (
                  <p className="text-center text-stone-400 text-xs">未选择单元</p>
                )}
              </div>
            )}
          </div>

          {/* Panel 4: Operation Logs */}
          <div className="flex min-h-0 flex-1 flex-col">
            <button
              className="flex w-full items-center justify-between border-b border-stone-100 px-3 py-2.5 text-left hover:bg-stone-50"
              onClick={() => togglePanel('logs')}
            >
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">操作日志</span>
              {expandedPanels.logs ? <ChevronUp className="h-3 w-3 text-stone-400" /> : <ChevronDown className="h-3 w-3 text-stone-400" />}
            </button>

            {expandedPanels.logs && (
              <div className="flex-1 p-2">
                <ScrollArea className="h-full rounded-lg border border-stone-200 bg-stone-950">
                  <pre className="p-2.5 font-mono text-[10px] text-stone-400 whitespace-pre-wrap">
                    {log.join('\n\n') || '暂无日志'}
                  </pre>
                </ScrollArea>
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Context Menu */}
      {contextMenu && ctxUnit && (
        <div
          ref={contextMenuRef}
          className="fixed z-50 min-w-[192px] rounded-lg border border-stone-200 bg-white py-1 shadow-xl"
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-stone-400">
            {ctxUnit.title || `单元 ${ctxUnit.seq}`}
          </div>
          <div className="my-1 border-t border-stone-100" />

          {/* Split */}
          <button
            disabled={busy}
            onClick={() => handleSplitUnit(contextMenu.unitId)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-stone-700 hover:bg-stone-50 disabled:opacity-40"
          >
            <Scissors className="h-3.5 w-3.5 text-stone-400" />
            切分（按段落）
          </button>

          <div className="my-1 border-t border-stone-100" />

          {/* Merge with prev */}
          <button
            disabled={busy || !ctxPrevUnit}
            onClick={() => ctxPrevUnit && handleMergeWithAdjacent(contextMenu.unitId, ctxPrevUnit.id)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-stone-700 hover:bg-stone-50 disabled:opacity-30"
          >
            <Merge className="h-3.5 w-3.5 text-stone-400" />
            与上一单元合并
            {ctxPrevUnit && <span className="ml-auto text-[10px] text-stone-400">#{ctxPrevUnit.seq}</span>}
          </button>

          {/* Merge with next */}
          <button
            disabled={busy || !ctxNextUnit}
            onClick={() => ctxNextUnit && handleMergeWithAdjacent(contextMenu.unitId, ctxNextUnit.id)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-stone-700 hover:bg-stone-50 disabled:opacity-30"
          >
            <Merge className="h-3.5 w-3.5 rotate-180 text-stone-400" />
            与下一单元合并
            {ctxNextUnit && <span className="ml-auto text-[10px] text-stone-400">#{ctxNextUnit.seq}</span>}
          </button>

          <div className="my-1 border-t border-stone-100" />

          {/* AI recompose */}
          <button
            disabled={busy}
            onClick={() => handleLlmRecompose(contextMenu.unitId)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-stone-700 hover:bg-stone-50 disabled:opacity-40"
          >
            <WandSparkles className="h-3.5 w-3.5 text-violet-400" />
            <span>AI 智能重组</span>
            <span className="ml-1 text-[10px] text-stone-400">
              （含{[ctxPrevUnit && '上文', ctxNextUnit && '下文'].filter(Boolean).join('+')}）
            </span>
          </button>

          <div className="my-1 border-t border-stone-100" />

          {/* Delete */}
          <button
            disabled={busy}
            onClick={() => handleDeleteUnit(contextMenu.unitId)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-red-600 hover:bg-red-50 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除该单元
          </button>
        </div>
      )}

      {/* Loading Overlay */}
      {busy && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-start justify-center bg-stone-950/5 pt-20">
          <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-4 py-2 text-xs text-stone-600 shadow-lg">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
            处理中...
          </div>
        </div>
      )}

      {/* Error Toast */}
      {lastError && (
        <div className="fixed inset-x-0 top-12 z-50 flex justify-center px-4 pt-2">
          <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 shadow-lg">
            {lastError}
          </div>
        </div>
      )}
    </div>
  )
}
