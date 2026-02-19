# Project Status

## Architecture Refactor (2026-02-19)

### Modules (Decoupled)
- **Module A: Import & Clean** - File upload, text cleaning, unit splitting
- **Module B: Translation** - Unit translation, strategy, glossary, sync

### Frontend Structure
- `App.tsx` - Top navigation with Import/Translate tabs
- `ImportClean.tsx` - Import & Clean workflow (new page)
- `Translate.tsx` - Translation workspace (English UI, collapsible panels)

### UI Improvements
- **Collapsible Panels** (Gentle approach):
  - API Config: collapsed by default
  - Strategy: expanded by default (commonly used)
  - Unit Info: collapsed by default
  - Logs: collapsed by default
- **Internationalization**: All UI text in English
- **Simplified Layout**: Reduced visual clutter

## Backend Status (MVP+)

## 已实现核心能力

- 项目管理：创建、列表、详情
- 导入：
  - 文本导入（txt/docx/pdf）
  - 结构化记录导入（records JSON）
  - 手工原文-译文对导入
- 清洗预览：创建与确认
- Unit 流程：
  - 智能切分
  - 单 Unit 拆分/合并（翻译中可调整）
  - Unit 列表/详情
- 策略：prompt、few-shot、特征扫描、skills 生成/更新/确认
- Glossary：术语新增/更新、列表、Unit 新词候选提取
- 翻译：Unit 翻译（当前为 mock，可替换模型）
- 翻译：Unit 翻译（支持 mock 与 OpenAI 兼容 provider，按项目配置切换）
- Tag Consistency Check：脚注标记数量一致性校验（确认前阻断）
- 上下文记忆：确认回写 memory + next summary
- 同步：
  - 前文回改触发 sync event
  - Dependency Graph 影响范围
  - sync diff 生成、策略切换（suggestive/term_only/partial_retranslate）
  - 单条/批量接受或拒绝
- 审计：关键动作写入 audit_logs

## 已暴露 API（server.py）

- GET
  - `/api/health`
  - `/api/projects`
  - `/api/projects/{id}`
  - `/api/projects/{id}/units`
  - `/api/projects/{id}/units/{unit_id}`
  - `/api/projects/{id}/prompts`
  - `/api/projects/{id}/skills`
  - `/api/projects/{id}/translator-config`
  - `/api/projects/{id}/glossary`
  - `/api/projects/{id}/sync-events`
  - `/api/projects/{id}/sync-events/{sync_event_id}/diffs`
- POST
  - `/api/init`
  - `/api/projects`
  - `/api/projects/{id}/manual-pair`
  - `/api/projects/{id}/import-structured`
  - `/api/projects/{id}/import-text`
  - `/api/documents/{id}/clean-preview`
  - `/api/clean/{clean_version_id}/confirm`
  - `/api/projects/{id}/split`
  - `/api/projects/{id}/units/{unit_id}/split`
  - `/api/projects/{id}/units/merge`
  - `/api/projects/{id}/prompt`
  - `/api/projects/{id}/few-shot`
  - `/api/projects/{id}/scan-features`
  - `/api/projects/{id}/skills/generate`
  - `/api/projects/{id}/skills/update`
  - `/api/projects/{id}/translator-config`
  - `/api/projects/{id}/strategy/confirm`
  - `/api/projects/{id}/glossary/upsert`
  - `/api/projects/{id}/units/{unit_id}/extract-terms`
  - `/api/projects/{id}/units/{unit_id}/translate`
  - `/api/projects/{id}/units/{unit_id}/confirm`
  - `/api/projects/{id}/units/{unit_id}/edit`
  - `/api/projects/{id}/sync-events/{sync_event_id}/strategy`
  - `/api/projects/{id}/sync-diffs/{sync_diff_id}/apply`
  - `/api/projects/{id}/sync-events/{sync_event_id}/apply-all`

## 验证脚本

- `python3 agentic_translator/scripts/run_checks.py`
- `python3 agentic_translator/scripts/demo_validation.py`
