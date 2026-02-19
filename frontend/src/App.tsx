import { useState } from 'react'
import { Languages, Upload, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import ImportClean from './ImportClean'
import Translate from './Translate'

type Page = 'import' | 'translate'

export default function App() {
  const [currentPage, setCurrentPage] = useState<Page>('import')
  const [projectId, setProjectId] = useState<number | null>(null)

  return (
    <div className="h-screen flex flex-col bg-stone-50">
      {/* Top Navigation */}
      <header className="shrink-0 flex h-12 items-center gap-4 border-b border-stone-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <Languages className="h-5 w-5 text-stone-700" />
          <span className="text-sm font-semibold tracking-tight text-stone-900">
            智译工作台
          </span>
        </div>

        <div className="h-6 w-px bg-stone-200" />

        {/* Navigation Buttons */}
        <nav className="flex items-center gap-1">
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
          <Button variant="ghost" size="sm" className="gap-1.5">
            <Settings className="h-4 w-4" />
            设置
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden">
        {currentPage === 'import'
          ? <ImportClean projectId={projectId} setProjectId={setProjectId} />
          : <Translate projectId={projectId} setProjectId={setProjectId} />}
      </main>
    </div>
  )
}
