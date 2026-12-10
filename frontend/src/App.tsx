import { useEffect, useRef, useState } from 'react'
import { Languages, Upload, Settings, X, Eye, EyeOff, KeyRound, Zap, CheckCircle2, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import ImportClean from './ImportClean'
import Translate from './Translate'
import Projects from './Projects'

type Page = 'import' | 'translate' | 'projects'

type GlobalAiConfig = {
  provider: string
  model: string
  api_base: string
  api_format: string
  temperature: number
  enabled: number
  has_api_key: boolean
}

type ProviderDef = {
  id: string
  label: string
  category: string
  api_format: 'openai' | 'anthropic'
  api_base: string
  models: string[]
}

const PROVIDER_CATALOG: ProviderDef[] = [
  {
    id: 'moonshot', label: 'Moonshot', category: '国产模型',
    api_format: 'openai', api_base: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2.5', 'moonshot-v1-128k', 'moonshot-v1-32k', 'moonshot-v1-8k'],
  },
  {
    id: 'deepseek', label: 'DeepSeek', category: '国产模型',
    api_format: 'openai', api_base: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'qwen', label: '通义千问', category: '国产模型',
    api_format: 'openai', api_base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-long'],
  },
  {
    id: 'zhipu', label: '智谱 GLM', category: '国产模型',
    api_format: 'openai', api_base: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
  },
  {
    id: 'anthropic', label: 'Claude', category: '海外模型',
    api_format: 'anthropic', api_base: 'https://api.anthropic.com',
    models: ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'],
  },
  {
    id: 'openai', label: 'OpenAI', category: '海外模型',
    api_format: 'openai', api_base: 'https://api.openai.com/v1',
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'o3', 'o4-mini', 'gpt-4o'],
  },
  {
    id: 'gemini', label: 'Gemini', category: '海外模型',
    api_format: 'openai', api_base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.0-flash', 'gemini-2.5-pro', 'gemini-1.5-pro'],
  },
  {
    id: 'custom', label: '自定义', category: '自定义',
    api_format: 'openai', api_base: '',
    models: [],
  },
]

const CATEGORIES = ['国产模型', '海外模型', '自定义']

async function apiFetch<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '请求失败')
  return data as T
}

export default function App() {
  const [currentPage, setCurrentPage] = useState<Page>('import')
  const [projectId, setProjectId] = useState<number | null>(null)
  const [showSettings, setShowSettings] = useState(false)

  // Global AI config state
  const [globalCfg, setGlobalCfg] = useState<GlobalAiConfig | null>(null)
  const [cfgProvider, setCfgProvider] = useState('moonshot')
  const [cfgModel, setCfgModel] = useState('kimi-k2.5')
  const [cfgApiBase, setCfgApiBase] = useState('https://api.moonshot.cn/v1')
  const [cfgApiFormat, setCfgApiFormat] = useState<'openai' | 'anthropic'>('openai')
  const [cfgApiKey, setCfgApiKey] = useState('')
  const [cfgTemperature, setCfgTemperature] = useState(0.3)
  const [cfgEnabled, setCfgEnabled] = useState(false)
  const [showKeyText, setShowKeyText] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)

  const overlayRef = useRef<HTMLDivElement>(null)

  async function fetchGlobalConfig() {
    try {
      const cfg = await apiFetch<GlobalAiConfig>('/api/config/ai')
      setGlobalCfg(cfg)
      // Match saved provider to catalog; fall back to 'custom'
      const knownIds = PROVIDER_CATALOG.map(p => p.id)
      setCfgProvider(knownIds.includes(cfg.provider) ? cfg.provider : 'custom')
      setCfgModel(cfg.model)
      setCfgApiBase(cfg.api_base)
      setCfgApiFormat((cfg.api_format === 'anthropic' ? 'anthropic' : 'openai') as 'openai' | 'anthropic')
      setCfgTemperature(cfg.temperature)
      setCfgEnabled(cfg.enabled === 1)
    } catch {
      // non-fatal
    }
  }

  async function saveGlobalConfig() {
    setSaving(true)
    setSaveMsg(null)
    try {
      const body: Record<string, unknown> = {
        provider: cfgProvider,
        model: cfgModel,
        api_base: cfgApiBase,
        api_format: cfgApiFormat,
        temperature: cfgTemperature,
        enabled: cfgEnabled,
      }
      if (cfgApiKey.trim()) body.api_key = cfgApiKey.trim()
      const cfg = await apiFetch<GlobalAiConfig>('/api/config/ai', 'POST', body)
      setGlobalCfg(cfg)
      setCfgApiKey('')
      setSaveMsg('已保存')
      setTimeout(() => setSaveMsg(null), 3000)
    } catch (e) {
      setSaveMsg(`保存失败: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    fetchGlobalConfig()
  }, [])

  // Close modal on overlay click
  useEffect(() => {
    if (!showSettings) return
    function onMouseDown(e: MouseEvent) {
      if (overlayRef.current === e.target) setShowSettings(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [showSettings])

  const aiStatusLabel = globalCfg
    ? (globalCfg.has_api_key
        ? (globalCfg.enabled ? '✓ AI 已启用' : 'AI 已配置（未启用）')
        : '未配置 AI')
    : '...'

  const aiStatusClass = globalCfg?.has_api_key && globalCfg.enabled
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : globalCfg?.has_api_key
    ? 'bg-amber-50 text-amber-700 border-amber-200'
    : 'bg-stone-100 text-stone-400 border-stone-200'

  return (
    <div className="h-screen flex flex-col bg-stone-50">
      {/* Top Navigation */}
      <header className="shrink-0 flex h-12 items-center gap-4 border-b border-stone-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <Languages className="h-5 w-5 text-stone-700" />
          <span className="text-sm font-semibold tracking-tight text-stone-900">智译工作台</span>
        </div>

        <div className="h-6 w-px bg-stone-200" />

        {/* Navigation Buttons */}
        <nav className="flex items-center gap-1">
          <Button
            variant={currentPage === 'projects' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setCurrentPage('projects')}
            className="gap-1.5"
          >
            <FolderOpen className="h-4 w-4" />
            项目
          </Button>
          <Button
            variant={currentPage === 'import' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setCurrentPage('import')}
            className="gap-1.5"
          >
            <Upload className="h-4 w-4" />
            导入与清洗
          </Button>
          <Button
            variant={currentPage === 'translate' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setCurrentPage('translate')}
            className="gap-1.5"
          >
            <Languages className="h-4 w-4" />
            翻译
          </Button>
        </nav>

        {projectId && (
          <span className="rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-500">
            当前项目 #{projectId}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {/* AI status pill */}
          <button
            onClick={() => setShowSettings(true)}
            className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors hover:opacity-80 ${aiStatusClass}`}
          >
            {aiStatusLabel}
          </button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => setShowSettings(true)}
          >
            <Settings className="h-4 w-4" />
            设置
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden">
        {currentPage === 'projects' && (
          <Projects
            projectId={projectId}
            setProjectId={setProjectId}
            navigateTo={setCurrentPage}
          />
        )}
        {currentPage === 'import' && (
          <ImportClean
            projectId={projectId}
            setProjectId={setProjectId}
            globalAiReady={!!(globalCfg?.has_api_key && globalCfg.enabled)}
          />
        )}
        {currentPage === 'translate' && (
          <Translate projectId={projectId} setProjectId={setProjectId} />
        )}
      </main>

      {/* Settings Modal */}
      {showSettings && (
        <div
          ref={overlayRef}
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 backdrop-blur-sm"
        >
          <div className="relative w-full max-w-lg rounded-2xl border border-stone-200 bg-white shadow-2xl max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-stone-100 px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">全局 AI 配置</h2>
                <p className="mt-0.5 text-[11px] text-stone-400">适用于翻译、内容切分、智能重组等所有 AI 场景</p>
              </div>
              <button
                onClick={() => setShowSettings(false)}
                className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-5 space-y-4">
              {/* Provider selection grouped by category */}
              <div>
                <label className="mb-2 block text-xs font-medium text-stone-700">服务商</label>
                {CATEGORIES.map(cat => {
                  const providers = PROVIDER_CATALOG.filter(p => p.category === cat)
                  return (
                    <div key={cat} className="mb-3">
                      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">{cat}</p>
                      <div className="grid grid-cols-4 gap-1.5">
                        {providers.map(p => (
                          <button
                            key={p.id}
                            className={`rounded-lg border py-1.5 text-[11px] font-medium transition-colors ${
                              cfgProvider === p.id
                                ? 'border-stone-900 bg-stone-900 text-white'
                                : 'border-stone-200 text-stone-600 hover:border-stone-400'
                            }`}
                            onClick={() => {
                              setCfgProvider(p.id)
                              setCfgApiFormat(p.api_format)
                              if (p.api_base) setCfgApiBase(p.api_base)
                              if (p.models.length > 0) setCfgModel(p.models[0])
                            }}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* API Key */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-stone-700">API Key</label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                  <input
                    type={showKeyText ? 'text' : 'password'}
                    value={cfgApiKey}
                    onChange={e => setCfgApiKey(e.target.value)}
                    placeholder={globalCfg?.has_api_key ? '已保存（输入新值以更新）' : '输入 API Key…'}
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 py-2 pl-9 pr-10 text-sm focus:border-stone-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600"
                    onClick={() => setShowKeyText(v => !v)}
                  >
                    {showKeyText ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {globalCfg?.has_api_key && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-emerald-600">
                    <CheckCircle2 className="h-3 w-3" />已保存 API Key，留空则保持不变
                  </p>
                )}
              </div>

              {/* Model */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-stone-700">模型</label>
                {(() => {
                  const providerDef = PROVIDER_CATALOG.find(p => p.id === cfgProvider)
                  if (providerDef && providerDef.models.length > 0) {
                    return (
                      <select
                        value={cfgModel}
                        onChange={e => setCfgModel(e.target.value)}
                        className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm focus:border-stone-400 focus:outline-none"
                      >
                        {providerDef.models.map(m => <option key={m} value={m}>{m}</option>)}
                        <option value={cfgModel && !providerDef.models.includes(cfgModel) ? cfgModel : '__custom__'}>
                          {cfgModel && !providerDef.models.includes(cfgModel) ? cfgModel : '自定义…'}
                        </option>
                      </select>
                    )
                  }
                  return (
                    <input
                      value={cfgModel}
                      onChange={e => setCfgModel(e.target.value)}
                      placeholder="模型名称，如 gpt-4o"
                      className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm focus:border-stone-400 focus:outline-none"
                    />
                  )
                })()}
              </div>

              {/* API Base — always visible for transparency, editable */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-stone-700">
                  API Base URL
                  {cfgApiFormat === 'anthropic' && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700">Anthropic 原生格式</span>
                  )}
                </label>
                <input
                  value={cfgApiBase}
                  onChange={e => setCfgApiBase(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm focus:border-stone-400 focus:outline-none"
                />
              </div>

              {/* Temperature */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-stone-700">温度（创意度）</label>
                  <span className="text-xs font-mono text-stone-500">{cfgTemperature.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0" max="1" step="0.05"
                  value={cfgTemperature}
                  onChange={e => setCfgTemperature(parseFloat(e.target.value))}
                  className="w-full accent-stone-900"
                />
                <div className="mt-0.5 flex justify-between text-[10px] text-stone-400">
                  <span>精确 0.0</span>
                  <span>均衡 0.3</span>
                  <span>创意 1.0</span>
                </div>
              </div>

              {/* Enable toggle */}
              <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-stone-800">启用 AI</p>
                  <p className="text-[11px] text-stone-400">开启后翻译、切分等操作将自动调用 AI</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCfgEnabled(v => !v)}
                  className={`relative h-6 w-11 rounded-full transition-colors ${cfgEnabled ? 'bg-emerald-500' : 'bg-stone-300'}`}
                >
                  <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-200 ${cfgEnabled ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-stone-100 px-6 py-4">
              <p className="text-[11px] text-stone-400">
                {saveMsg ? (
                  <span className={saveMsg.startsWith('保存失败') ? 'text-red-500' : 'text-emerald-600'}>
                    {saveMsg}
                  </span>
                ) : '配置保存后立即对所有项目生效'}
              </p>
              <Button
                disabled={saving}
                className="gap-1.5 bg-stone-900 text-white hover:bg-stone-800"
                onClick={saveGlobalConfig}
              >
                <Zap className="h-3.5 w-3.5" />
                {saving ? '保存中…' : '保存配置'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
