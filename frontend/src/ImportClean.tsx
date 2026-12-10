import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Upload, Plus, CheckCircle2, Loader2,
  ChevronRight, BookOpen, FolderOpen, Scissors
} from 'lucide-react'

const STEPS = ['创建项目', '导入内容', '预览确认', '切分单元']

interface Props {
  projectId: number | null
  setProjectId: (id: number) => void
  globalAiReady?: boolean
}

export default function ImportClean({ projectId: propProjectId, setProjectId: setSharedProjectId, globalAiReady }: Props) {
  const [projectName, setProjectName] = useState('我的翻译项目')
  const [sourceLang, setSourceLang] = useState('en')
  const [targetLang, setTargetLang] = useState('zh')
  const [rawText, setRawText] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  // localProjectId: only set when user creates a project IN THIS SESSION
  // This prevents Translate's auto-selected project from locking language selects
  const [localProjectId, setLocalProjectId] = useState<number | null>(null)
  const [documentId, setDocumentId] = useState<number | null>(null)
  const [charCount, setCharCount] = useState<number>(0)
  const [splitCount, setSplitCount] = useState<number>(0)
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [lastError, setLastError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  // Effective project ID for API calls: prefer locally created, fall back to shared
  const projectId = localProjectId ?? propProjectId

  // Derive current step from actual state
  const currentStep = splitCount > 0 ? 3
    : documentId ? 2
    : projectId ? 1
    : 0

  useEffect(() => {
    if (!lastError) return
    const t = setTimeout(() => setLastError(null), 5000)
    return () => clearTimeout(t)
  }, [lastError])

  function appendLog(title: string, payload: unknown) {
    setLog(l => [`[${new Date().toLocaleTimeString()}] ${title}\n${JSON.stringify(payload, null, 2)}`, ...l].slice(0, 50))
  }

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

  async function handleCreateProject() {
    const out = await run('创建项目', async () => {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: projectName, source_lang: sourceLang, target_lang: targetLang }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '请求失败')
      return data as { project_id: number }
    })
    if (out) {
      setLocalProjectId(out.project_id)
      setSharedProjectId(out.project_id)
    }
  }

  async function handleUploadFile() {
    if (!selectedFile || !projectId) return
    const out = await run('上传文件', async () => {
      const formData = new FormData()
      formData.append('file', selectedFile)
      const res = await fetch(`/api/projects/${projectId}/upload`, {
        method: 'POST',
        body: formData,
        // Do NOT set Content-Type — browser sets it with boundary automatically
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '上传失败')
      return data as { document_id?: number; char_count?: number; unit_ids?: number[]; count?: number }
    })
    if (!out) return
    if (out.document_id) {
      // Text document (.txt/.pdf/.docx): needs split step
      setDocumentId(out.document_id)
      setCharCount(out.char_count ?? 0)
    } else if (out.unit_ids) {
      // Structured file (.csv/.xlsx/.json): units already created, skip split
      setSplitCount(out.count ?? out.unit_ids.length)
    }
  }

  async function handleImportText() {
    if (!rawText.trim() || !projectId) return
    const out = await run('导入文本', async () => {
      const res = await fetch(`/api/projects/${projectId}/import-text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '导入失败')
      return data as { document_id: number; char_count: number }
    })
    if (out) {
      setDocumentId(out.document_id)
      setCharCount(out.char_count ?? rawText.length)
    }
  }

  async function handleSplit() {
    if (!projectId || !documentId) return
    const out = await run('切分单元', async () => {
      const res = await fetch(`/api/projects/${projectId}/split`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: documentId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '切分失败')
      return data as { units_created: number }
    })
    if (out) {
      setSplitCount(out.units_created)
    }
  }

  return (
    <div className="h-full flex flex-col">
      {/* Progress Steps */}
      <div className="shrink-0 border-b border-stone-200 bg-white px-6 py-4">
        <div className="flex items-center gap-2">
          {STEPS.map((label, i) => (
            <div key={i} className="flex items-center">
              <div className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors ${
                i < currentStep
                  ? 'bg-emerald-100 text-emerald-700'
                  : i === currentStep
                  ? 'bg-stone-900 text-white'
                  : 'bg-stone-100 text-stone-400'
              }`}>
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20 text-xs font-bold">
                  {i < currentStep ? '✓' : i + 1}
                </span>
                <span>{label}</span>
              </div>
              {i < STEPS.length - 1 && (
                <ChevronRight className="mx-2 h-4 w-4 text-stone-300" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="flex-1 grid grid-cols-2 gap-6 overflow-hidden p-6">
        {/* Left Panel - Project Setup & Import */}
        <ScrollArea className="h-full rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
          <h2 className="mb-6 flex items-center gap-2 text-lg font-semibold text-stone-900">
            <FolderOpen className="h-5 w-5 text-stone-500" />
            项目设置与导入
          </h2>

          {/* Project Name */}
          <div className="mb-6 space-y-2">
            <label className="text-sm font-medium text-stone-700">项目名称</label>
            <div className="flex gap-2">
              <Input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="输入项目名称..."
                disabled={!!localProjectId}
              />
              <Button
                className="shrink-0 bg-stone-900 hover:bg-stone-800"
                disabled={busy || !!localProjectId || !projectName.trim()}
                onClick={handleCreateProject}
              >
                <Plus className="mr-1 h-4 w-4" />
                创建
              </Button>
            </div>
            {localProjectId && (
              <p className="text-xs text-emerald-600">✓ 项目已创建（ID: {localProjectId}）</p>
            )}
          </div>

          {/* Language Pair */}
          <div className="mb-6 grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-700">源语言</label>
              <select
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value)}
                disabled={!!localProjectId}
                className="w-full rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm disabled:opacity-50"
              >
                <option value="en">英语</option>
                <option value="zh">中文</option>
                <option value="ja">日语</option>
                <option value="ko">韩语</option>
                <option value="de">德语</option>
                <option value="fr">法语</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-700">目标语言</label>
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                disabled={!!localProjectId}
                className="w-full rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm disabled:opacity-50"
              >
                <option value="zh">中文</option>
                <option value="en">英语</option>
                <option value="ja">日语</option>
                <option value="ko">韩语</option>
                <option value="de">德语</option>
                <option value="fr">法语</option>
              </select>
            </div>
          </div>

          {/* File Upload */}
          <div className="mb-6 space-y-2">
            <label className="text-sm font-medium text-stone-700">上传文件</label>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept=".txt,.pdf,.docx,.csv,.xlsx,.json"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={!!documentId}
                className="flex-1 flex items-center gap-2 rounded-lg border-2 border-dashed border-stone-300 bg-stone-50 px-4 py-3 text-left text-sm text-stone-600 transition-colors hover:border-stone-400 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Upload className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {selectedFile ? selectedFile.name : '选择文件（.txt .pdf .docx .csv .xlsx .json）'}
                </span>
              </button>
              <Button
                variant="outline"
                disabled={busy || !selectedFile || !projectId || !!documentId}
                onClick={handleUploadFile}
              >
                上传
              </Button>
            </div>
          </div>

          {/* Or Paste Text */}
          <div className="mb-6 space-y-2">
            <label className="text-sm font-medium text-stone-700">或粘贴文本</label>
            <Textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="在此粘贴文本内容..."
              disabled={!!documentId}
              className="min-h-[200px] resize-none font-mono text-sm disabled:opacity-50"
            />
            <Button
              variant="outline"
              className="w-full"
              disabled={busy || !rawText.trim() || !projectId || !!documentId}
              onClick={handleImportText}
            >
              导入文本
            </Button>
          </div>

          {/* Status hints */}
          {!localProjectId && !propProjectId && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
              请先创建项目，再点击上传或导入
            </div>
          )}
          {documentId && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              ✓ 内容已导入（{charCount.toLocaleString()} 字符）
            </div>
          )}
        </ScrollArea>

        {/* Right Panel - Preview & Split */}
        <ScrollArea className="h-full rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
          <h2 className="mb-6 flex items-center gap-2 text-lg font-semibold text-stone-900">
            <Scissors className="h-5 w-5 text-stone-500" />
            预览与切分
          </h2>

          {/* Preview Area */}
          <div className="mb-6 rounded-lg border border-stone-200 bg-stone-50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-medium text-stone-700">内容预览</span>
              {charCount > 0 && (
                <span className="text-xs text-stone-400">{charCount.toLocaleString()} 字符</span>
              )}
            </div>
            {documentId ? (
              <div className="min-h-[200px] max-h-[300px] overflow-auto rounded bg-white p-4 font-mono text-sm text-stone-700 whitespace-pre-wrap">
                {rawText || '（文件内容已导入，字符数：' + charCount.toLocaleString() + '）'}
              </div>
            ) : (
              <div className="min-h-[200px] rounded bg-white p-4 text-sm text-stone-400">
                <BookOpen className="mx-auto mb-2 h-8 w-8 opacity-30" />
                <p className="text-center">请先导入内容</p>
              </div>
            )}
          </div>

          {/* Split Info */}
          <div className="mb-4 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-600">
            <p className="mb-1 font-medium text-stone-700">切分策略：规则清洗 + LLM 段落重构</p>
            <ul className="space-y-0.5 text-xs text-stone-500">
              <li>① 规则清洗：去除页码、修复 PDF 换行截断</li>
              <li>② LLM 重构：识别自然段落边界，合并碎行</li>
              <li>③ 按目标字数分组（约 500 字 / 单元，上限 1500 字）</li>
            </ul>
          </div>

          {/* AI config status for split */}
          <div className={`mb-6 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs ${
            globalAiReady
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-amber-200 bg-amber-50 text-amber-700'
          }`}>
            <span className="mt-px text-base leading-none">{globalAiReady ? '✓' : '⚠'}</span>
            <div>
              {globalAiReady ? (
                <p className="font-medium">AI 已启用，切分时将调用 LLM 重构段落</p>
              ) : (
                <>
                  <p className="font-medium">未启用 AI，将使用规则切分（效果较弱）</p>
                  <p className="mt-0.5 text-amber-600">
                    点击右上角「设置」配置 API Key 并启用 AI 后，可获得更准确的段落识别效果
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Confirm & Split / Success */}
          {splitCount > 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              ✓ 已切分为 {splitCount} 个翻译单元，请前往「翻译」页面继续
            </div>
          ) : (
            <Button
              className="w-full bg-stone-900 hover:bg-stone-800"
              disabled={busy || !documentId}
              onClick={handleSplit}
            >
              <CheckCircle2 className="mr-2 h-4 w-4" />
              确认并切分为单元
            </Button>
          )}

          {/* Log */}
          {log.length > 0 && (
            <div className="mt-6 rounded-lg border border-stone-200 bg-stone-950 p-3">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-stone-500">操作日志</p>
              <pre className="max-h-[150px] overflow-auto font-mono text-xs text-stone-400">
                {log.join('\n\n')}
              </pre>
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Loading Overlay */}
      {busy && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-start justify-center bg-stone-950/5 pt-20">
          <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm text-stone-600 shadow-lg">
            <Loader2 className="h-4 w-4 animate-spin text-stone-400" />
            处理中...
          </div>
        </div>
      )}

      {/* Error Toast */}
      {lastError && (
        <div className="fixed inset-x-0 top-16 z-50 flex justify-center px-4">
          <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 shadow-lg">
            {lastError}
          </div>
        </div>
      )}
    </div>
  )
}
