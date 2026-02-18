import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  FileText, RefreshCw, Plus, CheckCircle2, Sparkles,
  Languages, ChevronRight, Upload, Loader2, BookOpen,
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
  not_started: '未开始',
  translated: '已翻译',
  confirmed: '已确认',
  needs_sync: '待同步',
  needs_review: '待审阅',
}

function statusStyle(status: string) {
  if (status === 'confirmed') return 'bg-emerald-50 text-emerald-700 border border-emerald-200'
  if (status === 'needs_sync') return 'bg-amber-50 text-amber-700 border border-amber-200'
  if (status === 'translated') return 'bg-blue-50 text-blue-700 border border-blue-200'
  if (status === 'needs_review') return 'bg-orange-50 text-orange-700 border border-orange-200'
  return 'bg-stone-100 text-stone-500 border border-stone-200'
}

const STEPS = ['创建项目', '导入内容', '切分单元', '确认策略', '开始翻译']

export default function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [projectName, setProjectName] = useState('我的翻译项目')

  const [rawText, setRawText] = useState('Chapter 1\nA line [1]\n\nChapter 2\nAnother line [2]')
  const [documentId, setDocumentId] = useState<number | null>(null)
  const [cleanVersionId, setCleanVersionId] = useState<number | null>(null)
  const [strategyConfirmed, setStrategyConfirmed] = useState(false)

  const [prompt, setPrompt] = useState('请准确翻译，保留所有注释标记。')
  const [units, setUnits] = useState<Unit[]>([])
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null)
  const [sourceText, setSourceText] = useState('')
  const [targetText, setTargetText] = useState('')

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [log, setLog] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [lastError, setLastError] = useState<string | null>(null)

  const selectedUnit = useMemo(() => units.find((u) => u.id === selectedUnitId) || null, [units, selectedUnitId])
  const confirmedCount = useMemo(() => units.filter((u) => u.status === 'confirmed').length, [units])

  const stepDone = [
    !!projectId,
    !!documentId || units.length > 0,
    units.length > 0,
    strategyConfirmed,
    units.some((u) => u.status === 'confirmed'),
  ]
  const currentStep = stepDone.findIndex((d) => !d)

  function appendLog(title: string, payload: unknown) {
    setLog((l) => [`[${new Date().toLocaleTimeString()}] ${title}\n${JSON.stringify(payload, null, 2)}`, ...l].slice(0, 80))
  }

  async function refreshProjects() {
    const data = await api<{ projects: Project[] }>('/api/projects')
    setProjects(data.projects)
    if (!projectId && data.projects.length) {
      const first = data.projects[0]
      setProjectId(first.id)
      if (first.status === 'translating' || first.status === 'completed') {
        setStrategyConfirmed(true)
      }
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

  function goToNextUnit() {
    if (!selectedUnitId) return
    const idx = units.findIndex((u) => u.id === selectedUnitId)
    if (idx >= 0 && idx < units.length - 1) setSelectedUnitId(units[idx + 1].id)
  }

  useEffect(() => {
    refreshProjects().catch((e) => appendLog('初始化错误', e.message))
  }, [])

  useEffect(() => {
    if (projectId) refreshUnits(projectId).catch((e) => appendLog('刷新单元失败', e.message))
  }, [projectId])

  useEffect(() => {
    if (selectedUnitId) loadUnitDetail(selectedUnitId).catch((e) => appendLog('加载单元失败', e.message))
  }, [selectedUnitId])

  useEffect(() => {
    if (!lastError) return
    const t = setTimeout(() => setLastError(null), 5000)
    return () => clearTimeout(t)
  }, [lastError])

  async function run(action: string, fn: () => Promise<unknown>) {
    setBusy(true)
    setLastError(null)
    try {
      const out = await fn()
      appendLog(action, out)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      appendLog(`${action} 失败`, msg)
      setLastError(`[${action}] ${msg}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-screen overflow-hidden bg-stone-50">
      {/* ── 顶部导航栏 ── */}
      <header className="sticky top-0 z-20 flex h-11 items-center gap-3 border-b border-stone-200 bg-white/95 px-5 backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <Languages className="h-4 w-4 text-stone-700" />
          <span className="text-sm font-semibold tracking-tight text-stone-900">智能翻译台</span>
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
            onClick={() => run('刷新项目', refreshProjects)}>
            <RefreshCw className="h-3 w-3" />刷新
          </Button>
          <Button size="sm" disabled={busy}
            className="h-7 gap-1.5 bg-stone-900 text-xs text-white hover:bg-stone-700"
            onClick={() => run('新建项目', async () => {
              const out = await api<{ project_id: number }>('/api/projects', 'POST', {
                name: projectName, source_lang: 'en', target_lang: 'zh',
              })
              setProjectId(out.project_id)
              await refreshProjects()
              return out
            })}>
            <Plus className="h-3 w-3" />新建项目
          </Button>
        </div>
      </header>

      <main className="grid h-[calc(100vh-44px)] grid-cols-[288px_1fr_308px]">

        {/* ════════════════ 左侧栏 ════════════════ */}
        <aside className="flex flex-col border-r border-stone-200 bg-white">

          {/* 步骤进度 */}
          <div className="shrink-0 border-b border-stone-100 bg-stone-50 px-3 pb-3 pt-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-stone-400">操作流程</p>
            <div className="space-y-1">
              {STEPS.map((label, i) => {
                const done = stepDone[i]
                const active = i === (currentStep === -1 ? STEPS.length - 1 : currentStep)
                return (
                  <div key={i} className={`flex items-center gap-2 rounded-md px-2 py-1 text-xs transition-colors
                    ${done ? 'text-emerald-700' : active ? 'bg-stone-900/[0.05] font-semibold text-stone-900' : 'text-stone-400'}`}>
                    <span
                      className="flex shrink-0 items-center justify-center rounded-full text-[10px] font-bold leading-none"
                      style={{ width: 18, height: 18,
                        background: done ? '#10b981' : active ? '#1c1917' : '#e7e5e4',
                        color: done || active ? '#fff' : '#a8a29e' }}>
                      {done ? '✓' : i + 1}
                    </span>
                    <span>{label}</span>
                    {active && !done && <ChevronRight className="ml-auto h-3 w-3 text-stone-300" />}
                  </div>
                )
              })}
            </div>
          </div>

          {/* 项目设置 & 导入 */}
          <div className="shrink-0 border-b border-stone-100 p-3">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-stone-400">项目名称</p>
            <Input value={projectName} onChange={(e) => setProjectName(e.target.value)}
              className="mb-3 h-7 text-xs" placeholder="输入项目名称…" />

            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-stone-400">上传文件</p>
            <input ref={fileInputRef} type="file" className="hidden"
              accept=".txt,.pdf,.docx,.csv,.xlsx,.json"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)} />
            <div className="mb-3 flex gap-1.5">
              <button type="button" onClick={() => fileInputRef.current?.click()}
                className="flex flex-1 min-w-0 items-center gap-1.5 truncate rounded-md border border-dashed border-stone-300 bg-stone-50 px-2 py-1.5 text-left text-[11px] text-stone-500 transition-colors hover:border-stone-400 hover:bg-stone-100">
                <Upload className="h-3 w-3 shrink-0 text-stone-400" />
                <span className="truncate">{selectedFile ? selectedFile.name : '点击选择文件 (.txt .pdf .docx .csv .xlsx .json)'}</span>
              </button>
              <Button size="sm" variant="outline" disabled={busy || !projectId || !selectedFile}
                className="h-auto shrink-0 px-2.5 text-xs"
                onClick={() => run('上传文件', async () => {
                  if (!projectId || !selectedFile) throw new Error('请先选择文件并创建项目')
                  const formData = new FormData()
                  formData.append('file', selectedFile)
                  const res = await fetch(`/api/projects/${projectId}/upload`, { method: 'POST', body: formData })
                  const data = await res.json()
                  if (!res.ok) throw new Error(data.error || '上传失败')
                  setSelectedFile(null)
                  if (fileInputRef.current) fileInputRef.current.value = ''
                  if (data.type === 'structured') {
                    await refreshUnits(projectId)
                  } else {
                    setDocumentId(data.document_id)
                  }
                  return data
                })}>上传</Button>
            </div>

            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-stone-400">或粘贴文字</p>
            <Textarea value={rawText} onChange={(e) => setRawText(e.target.value)}
              className="mb-2 h-20 resize-none text-[11px] font-mono leading-relaxed" />
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" variant="outline" disabled={busy || !projectId}
                className="h-7 text-xs"
                onClick={() => run('导入文字', async () => {
                  if (!projectId) throw new Error('请先创建项目')
                  const out = await api<{ document_id: number }>(`/api/projects/${projectId}/import-text`, 'POST', { text: rawText })
                  setDocumentId(out.document_id)
                  return out
                })}>导入文字</Button>
              <Button size="sm" variant="outline" disabled={busy || !documentId}
                className="h-7 text-xs"
                onClick={() => run('清洗预览', async () => {
                  if (!documentId) throw new Error('请先导入文档')
                  const out = await api<{ clean_version_id: number }>(`/api/documents/${documentId}/clean-preview`, 'POST', {})
                  setCleanVersionId(out.clean_version_id)
                  return out
                })}>清洗预览</Button>
            </div>
            <Button size="sm" disabled={busy || !projectId || !documentId || !cleanVersionId}
              className="mt-1.5 h-7 w-full bg-stone-900 text-xs text-white hover:bg-stone-700"
              onClick={() => run('确认并切分', async () => {
                if (!projectId || !documentId || !cleanVersionId) throw new Error('请先完成导入和清洗步骤')
                await api(`/api/clean/${cleanVersionId}/confirm`, 'POST', {})
                const out = await api(`/api/projects/${projectId}/split`, 'POST', { document_id: documentId, mode: 'smart' })
                await refreshUnits(projectId)
                return out
              })}>确认并切分单元</Button>
          </div>

          {/* 单元列表 */}
          <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-3 py-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-stone-400">单元列表</span>
            {units.length > 0 && (
              <span className="text-[10px] text-stone-500">
                已确认&nbsp;
                <span className="font-semibold text-emerald-600">{confirmedCount}</span>
                /{units.length}
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1">
            <ScrollArea className="h-full">
              <div className="p-2">
                {units.length === 0 ? (
                  <div className="py-10 text-center">
                    <BookOpen className="mx-auto mb-2.5 h-7 w-7 text-stone-300" />
                    <p className="text-[12px] font-medium text-stone-400">暂无单元</p>
                    <p className="mt-0.5 text-[11px] text-stone-300">请先导入并切分文档</p>
                  </div>
                ) : (
                  units.map((u) => (
                    <button key={u.id} onClick={() => setSelectedUnitId(u.id)}
                      className={`mb-1 w-full rounded-md border px-2.5 py-2 text-left transition-all
                        ${selectedUnitId === u.id
                          ? 'border-stone-900 bg-stone-900 shadow-sm'
                          : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'}`}>
                      <div className="mb-0.5 flex items-start justify-between gap-1">
                        <span className={`truncate text-[11px] font-medium leading-tight ${selectedUnitId === u.id ? 'text-white' : 'text-stone-800'}`}>
                          {u.title || `第 ${u.seq} 节`}
                        </span>
                        <span className={`shrink-0 rounded px-1.5 py-px text-[9px] font-medium leading-tight
                          ${selectedUnitId === u.id ? 'bg-white/20 text-white' : statusStyle(u.status)}`}>
                          {STATUS_ZH[u.status] ?? u.status}
                        </span>
                      </div>
                      <span className={`text-[9px] ${selectedUnitId === u.id ? 'text-stone-400' : 'text-stone-400'}`}>
                        第 {u.seq} 节 · ID {u.id}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </ScrollArea>
          </div>
        </aside>

        {/* ════════════════ 中央工作区 ════════════════ */}
        <section className="flex flex-col bg-stone-50">

          {/* 工作区顶栏 */}
          <div className="flex shrink-0 items-center gap-3 border-b border-stone-200 bg-white px-4 py-2.5">
            <span className="text-sm font-semibold text-stone-900">翻译工作区</span>
            {selectedUnit ? (
              <>
                <span className="text-stone-300">·</span>
                <span className="max-w-[200px] truncate text-sm text-stone-500">{selectedUnit.title || `第 ${selectedUnit.seq} 节`}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusStyle(selectedUnit.status)}`}>
                  {STATUS_ZH[selectedUnit.status] ?? selectedUnit.status}
                </span>
                {selectedUnit.tag_check_status && (
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    selectedUnit.tag_check_status === 'pass'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-red-50 text-red-600'
                  }`}>
                    标记 {selectedUnit.tag_check_status === 'pass' ? '✓ 一致' : '✗ 不一致'}
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-stone-400">请在左侧选择一个单元</span>
            )}
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" disabled={busy || !selectedUnitId}
                className="h-7 text-xs"
                onClick={() => run('保存草稿', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选中单元')
                  return api(`/api/projects/${projectId}/units/${selectedUnitId}/edit`, 'POST', {
                    source: sourceText, target: targetText,
                  })
                })}>保存草稿</Button>
              <Button size="sm" variant="secondary" disabled={busy || !selectedUnitId}
                className="h-7 gap-1.5 text-xs"
                onClick={() => run('AI 翻译', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选中单元')
                  const out = await api<{ target_preview: string }>(`/api/projects/${projectId}/units/${selectedUnitId}/translate`, 'POST', {})
                  await loadUnitDetail(selectedUnitId)
                  return out
                })}>
                <Sparkles className="h-3 w-3" />AI 翻译
              </Button>
              <Button size="sm" disabled={busy || !selectedUnitId}
                className="h-7 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                onClick={() => run('确认单元', async () => {
                  if (!projectId || !selectedUnitId) throw new Error('未选中单元')
                  const out = await api(`/api/projects/${projectId}/units/${selectedUnitId}/confirm`, 'POST', { mismatch_policy: 'warn_block' })
                  await refreshUnits(projectId)
                  goToNextUnit()
                  return out
                })}>
                <CheckCircle2 className="h-3 w-3" />确认并继续
              </Button>
            </div>
          </div>

          {/* 编辑区 */}
          {!selectedUnit ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <FileText className="h-10 w-10 text-stone-300" />
              <p className="text-sm font-medium text-stone-500">尚未选择翻译单元</p>
              <p className="max-w-xs text-xs leading-relaxed text-stone-400">
                {units.length === 0
                  ? '请先在左侧完成：① 新建项目 → ② 导入内容 → ③ 切分单元'
                  : `共 ${units.length} 个单元，点击左侧列表中的单元开始翻译`}
              </p>
            </div>
          ) : (
            <div className="grid flex-1 grid-cols-2 gap-3 p-3">
              <div className="flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white shadow-sm">
                <div className="shrink-0 border-b border-stone-100 px-4 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">原文</p>
                </div>
                <Textarea value={sourceText} onChange={(e) => setSourceText(e.target.value)}
                  className="flex-1 resize-none rounded-none rounded-b-lg border-0 text-sm leading-7 focus-visible:ring-0 focus-visible:ring-offset-0" />
              </div>
              <div className="flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white shadow-sm">
                <div className="shrink-0 border-b border-stone-100 px-4 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">译文</p>
                </div>
                <Textarea value={targetText} onChange={(e) => setTargetText(e.target.value)}
                  className="flex-1 resize-none rounded-none rounded-b-lg border-0 text-sm leading-7 focus-visible:ring-0 focus-visible:ring-offset-0" />
              </div>
            </div>
          )}
        </section>

        {/* ════════════════ 右侧栏 ════════════════ */}
        <aside className="flex flex-col border-l border-stone-200 bg-white">

          {/* 翻译策略 */}
          <div className="shrink-0 border-b border-stone-100 p-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-stone-400">翻译策略</p>
            <p className="mb-1 text-[11px] font-medium text-stone-600">翻译提示词</p>
            <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)}
              className="mb-2 h-20 resize-none text-xs leading-relaxed" />
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" variant="outline" disabled={busy || !projectId}
                className="h-7 text-xs"
                onClick={() => run('设置提示词', async () => {
                  if (!projectId) throw new Error('未选择项目')
                  return api(`/api/projects/${projectId}/prompt`, 'POST', { content: prompt })
                })}>设置提示词</Button>
              <Button size="sm" variant="outline" disabled={busy || !projectId}
                className="h-7 text-xs"
                onClick={() => run('生成翻译技巧', async () => {
                  if (!projectId) throw new Error('未选择项目')
                  return api(`/api/projects/${projectId}/skills/generate`, 'POST', {})
                })}>生成技巧</Button>
            </div>
            <Button size="sm" disabled={busy || !projectId}
              className="mt-1.5 h-7 w-full bg-stone-900 text-xs text-white hover:bg-stone-700"
              onClick={() => run('确认策略', async () => {
                if (!projectId) throw new Error('未选择项目')
                const [pd, sd] = await Promise.all([
                  api<{ prompts: Array<{ version: number }> }>(`/api/projects/${projectId}/prompts`),
                  api<{ skills: Array<{ version: number }> }>(`/api/projects/${projectId}/skills`),
                ])
                if (!pd.prompts.length) throw new Error('请先设置翻译提示词')
                if (!sd.skills.length) throw new Error('请先生成翻译技巧')
                const pv = Math.max(...pd.prompts.map((p) => p.version))
                const sv = Math.max(...sd.skills.map((s) => s.version))
                const out = await api(`/api/projects/${projectId}/strategy/confirm`, 'POST', { prompt_version: pv, skills_version: sv })
                setStrategyConfirmed(true)
                return out
              })}>确认策略，开始翻译</Button>
          </div>

          {/* 当前单元信息 */}
          <div className="shrink-0 border-b border-stone-100 p-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-stone-400">当前单元信息</p>
            <div className="space-y-1.5 rounded-lg border border-stone-100 bg-stone-50 p-2.5 font-mono text-[11px]">
              {selectedUnit ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-stone-400">单元 ID</span>
                    <span className="text-stone-700">{selectedUnit.id}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-stone-400">状态</span>
                    <span className={`rounded px-1.5 py-px ${statusStyle(selectedUnit.status)}`}>
                      {STATUS_ZH[selectedUnit.status] ?? selectedUnit.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-stone-400">上下文版本</span>
                    <span className="text-stone-700">v{selectedUnit.context_version}</span>
                  </div>
                  {selectedUnit.tag_check_status && (
                    <div className="flex items-center justify-between">
                      <span className="text-stone-400">标记校验</span>
                      <span className={selectedUnit.tag_check_status === 'pass' ? 'text-emerald-600' : 'text-red-500'}>
                        {selectedUnit.tag_check_status === 'pass' ? '✓ 通过' : '✗ 未通过'}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-center text-stone-400">未选中单元</p>
              )}
            </div>
          </div>

          {/* 操作日志 */}
          <div className="flex min-h-0 flex-1 flex-col p-3">
            <p className="mb-2 shrink-0 text-[10px] font-bold uppercase tracking-widest text-stone-400">操作日志</p>
            <ScrollArea className="flex-1 rounded-lg border border-stone-200 bg-stone-950">
              <pre className="p-2.5 font-mono text-[10px] leading-relaxed text-stone-400 whitespace-pre-wrap">
                {log.join('\n\n') || '暂无操作记录'}
              </pre>
            </ScrollArea>
          </div>
        </aside>
      </main>

      {/* 加载遮罩 */}
      {busy && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-start justify-center bg-stone-950/5 pt-20">
          <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-4 py-2 text-xs text-stone-600 shadow-lg">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
            正在处理，请稍候…
          </div>
        </div>
      )}

      {/* 错误提示 */}
      {lastError && (
        <div className="fixed inset-x-0 top-12 z-50 flex justify-center px-4 pt-2">
          <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 shadow-lg">
            ⚠ {lastError}
          </div>
        </div>
      )}
    </div>
  )
}
