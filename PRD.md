# PRD：Agentic Translator（Unit级翻译平台）

- 版本：v0.1 (MVP)
- 日期：2026-02-18
- 负责人：待定

## 1. 背景与目标

传统“文档整体翻译”流程难以支持持续审校、上下文回写、策略迭代。目标是构建一个 agent 原生翻译平台：
- 前端以 Unit 为核心呈现（例如章节、节、小节等可独立操作单元）。
- 支持用户定义翻译效果（prompt + few-shot）。
- 支持系统先学习全文特征再生成可审核的 skills。
- 支持“翻译 -> 用户改 -> 确认 -> 回写上下文 -> 下一单位”闭环。
- 支持前文回改对后文翻译实时生效。

## 2. MVP 范围

### 2.1 In Scope
- 单项目、单语言对。
- 多输入导入：手工、CSV/XLSX/JSON、可复制文本 PDF/Word/TXT。
- PDF 导入清洗预览（切分前）。
- 手动切分单位 + 智能切分单位（章节号/标题识别）。
- prompt/few-shot 配置。
- 全文扫描 + 自动生成 skills（用户可实时修改并确认）。
- 全局术语表（显式管理）+ Unit 内术语增量回流。
- 按单位翻译、双语对照编辑、确认回写。
- 前文修改后向传播到后续单位翻译上下文。
- Unit 依赖图谱与差异同步建议（Diff）。
- 全流程版本追踪与审计日志。

### 2.2 Out of Scope
- OCR（扫描图片型 PDF）。
- 多团队复杂权限系统。
- 多项目并发调度优化。

## 3. 目标用户与场景

### 3.1 用户角色
- 主译者：配置策略、执行翻译、逐单位确认。
- 审校者：修改译文、回改前文、批准策略变更。

### 3.2 核心场景
- 图书翻译：按章切分并逐章翻译。
- 长文档本地化：按逻辑段落/章节处理。

## 4. 用户流程（主链路）

1. 创建项目并导入内容。
2. 选择单位切分方式：手动或智能。
3. 输入系统提示词与 few-shot 示例。
4. 触发全文扫描，生成初版 skills。
5. 用户实时修改并确认 prompt + skills。
6. 进入第 1 个单位翻译，展示 source-target 对照。
7. 用户实时修改原文/译文并确认。
8. 系统将确认译文写入上下文记忆。
9. 进入下一单位重复 6-8。
10. 若用户回改前文，系统更新后续单位上下文并重新生效。

## 5. 功能需求

## 5.1 导入模块
- FR-001：支持手工创建原文-译文对。
- FR-002：支持导入 `csv/xlsx/json`。
- FR-003：支持导入可提取文本 `pdf/word/txt`。
- FR-004：检测并提示扫描件 PDF 暂不支持。
- FR-005：PDF 导入后必须进入“清洗预览”步骤（页眉页脚、异常换行、乱码修正）并由用户确认后再进入切分。

## 5.2 单位切分模块
- FR-006：支持手动切分与合并单位。
- FR-007：支持按章节号/标题智能切分单位。
- FR-008：单位支持状态管理：`未开始/翻译中/待确认/已确认/回改待同步`。
- FR-009：支持翻译过程中的单位重切分（拆分/合并），并提供“译文继承策略”（保留原译文、按映射迁移、标记人工复核）。
- FR-010：对已确认单位执行重切分时，系统需提示影响范围并要求二次确认。

## 5.3 策略配置模块
- FR-011：支持输入系统提示词。
- FR-012：支持上传或录入 few-shot 示例。
- FR-013：支持全文扫描并生成特征摘要（术语密度、风格、专名分布、句式难点）。
- FR-014：支持自动生成 skills 草案。
- FR-015：skills 分层管理：`Global Skills`（全书）与 `Local Skills`（Unit/章节）。
- FR-016：skills 与 prompt 均支持实时编辑与版本保存。
- FR-017：未确认策略不可进入正式翻译。

## 5.4 术语表模块（Glossary）
- FR-018：提供显式全局术语表（最小形态为 Key-Value：源词 -> 标准译法）。
- FR-019：支持术语属性：适用范围、别名、优先级、最后确认版本。
- FR-020：翻译时术语命中提示与冲突提示（标准译法 vs 当前译文）。
- FR-021：支持从 Unit 结果中提取新增术语候选，审核后写回全局术语表。
- FR-022：支持术语变更触发影响分析（哪些 Unit 可能受影响）。

## 5.5 按单位翻译模块
- FR-023：按单位执行翻译。
- FR-024：翻译结果以“语言对”并排展示。
- FR-025：支持用户实时编辑源文与译文。
- FR-026：支持单位级“确认并继续”操作。
- FR-026a：Unit 翻译完成后执行 `Tag Consistency Check`（正则校验），检查原文与译文的脚注标记数量是否一致。
- FR-026b：若脚注标记数量不一致，系统支持两种策略配置：`自动驳回` 或 `高亮警告并阻止确认`。
- FR-026c：校验结果需展示“原文标记数 / 译文标记数 / 缺失或多余位置”。

## 5.6 上下文记忆、依赖图谱与后向传播
- FR-027：确认后的译文自动进入上下文记忆池。
- FR-028：后续单位翻译默认注入最新确认记忆。
- FR-029：维护 Unit Dependency Graph（术语引用、实体引用、前文摘要依赖、显式交叉引用）。
- FR-030：若前文单位被回改，系统标记后续单位“待同步”，并给出影响等级（高/中/低）。
- FR-031：支持三种同步策略：
  - 增量同步 skill（推荐）
  - 翻译前直接注入最新确认单位集合
  - 仅术语/实体一致性校正（不整段重译）
- FR-032：同步后可按需触发后续单位重译/局部修订。
- FR-033：同步执行前必须展示 Diff 预览（建议改动 vs 当前译文），由用户逐项确认。

## 5.7 审计与可追溯
- FR-034：记录 prompt、skills、术语表、单位译文的版本历史。
- FR-035：记录每次确认、回改、重译、同步策略选择的操作日志。
- FR-036：支持查看任一单位“当前版本 vs 历史版本”。

## 6. 前端交互要求（以单位为中心）

- 页面主结构：左侧“单位列表”，右侧“当前单位工作区”。
- 单位列表显示：单位名、进度状态、最后修改时间、是否待同步。
- 工作区显示：
  - 原文（可编辑）
  - 译文（可编辑）
  - 当前生效策略（prompt + skills 摘要）
  - 操作按钮：`保存草稿`、`确认并下一单位`、`回改标记`、`查看同步Diff`。
- 所有审核类内容（skills、prompt、单位译文）必须支持实时改。
- 同步场景下必须展示三栏对照：`当前译文` / `建议改动` / `改动原因（术语、实体、上下文）`。

## 7. 数据模型（MVP）

- `projects(id, name, source_lang, target_lang, status)`
- `documents(id, project_id, type, path, parsed_ok)`
- `document_clean_versions(id, document_id, version, cleaned_text, rules_json, confirmed)`
- `units(id, project_id, seq, title, source_text, target_text, status, context_version)`
- `unit_summaries(id, project_id, unit_id, summary_text, summary_version)` 
- `prompts(id, project_id, version, content, confirmed)`
- `few_shots(id, project_id, source_text, target_text, note)`
- `skills(id, project_id, version, content_json, confirmed)`
- `skills_scopes(id, skills_id, scope_type, scope_ref)` 
- `glossary_terms(id, project_id, source_term, target_term, aliases_json, priority, scope, confirmed_version)`
- `memories(id, project_id, unit_id, confirmed_target_text, version)`
- `sync_events(id, project_id, changed_unit_id, affected_units, strategy, done)`
- `unit_dependencies(id, project_id, from_unit_id, to_unit_id, dep_type, weight)`
- `sync_diffs(id, sync_event_id, unit_id, before_text, suggested_text, reason_json, accepted)`
- `audit_logs(id, project_id, entity_type, entity_id, action, operator, created_at)`

## 8. 状态机

### 8.1 项目状态
`草稿 -> 已导入 -> 已切分 -> 策略待确认 -> 翻译中 -> 已完成`

### 8.2 单位状态
`未开始 -> 翻译中 -> 待确认 -> 已确认`
回改分支：`已确认 -> 回改待同步 -> 已确认(新版本)`

## 9. 非功能需求

- NFR-001：单位级保存延迟 < 500ms（本地编辑感知）。
- NFR-002：单单位版本回溯查询 < 2s。
- NFR-003：操作日志不可丢失。
- NFR-004：导入失败需给出可读错误信息。
- NFR-005：同步影响分析（单次变更影响 200 Unit）在 5s 内返回初步结果。
- NFR-006：Diff 生成需可复现（同版本输入输出一致）。

## 10. 验收标准（MVP）

- AC-001：用户可成功导入 `txt/pdf(word-selectable)/word/csv/xlsx/json`。
- AC-001a：PDF 导入后用户可在“清洗预览”中修改并确认文本。
- AC-002：用户可手动切分单位与智能切分单位。
- AC-002a：翻译进行中可拆分/合并单位，且已有译文不会丢失。
- AC-003：用户可编辑并确认 prompt + skills 后开始翻译。
- AC-004：每个单位翻译后可实时修改并确认。
- AC-004a：当原文含 3 个脚注标记时，译文脚注标记不是 3 个则不可直接确认（按策略驳回或高亮阻断）。
- AC-005：确认译文能在下一单位翻译中生效。
- AC-006：前文回改后，后续单位被正确标记并可同步更新上下文。
- AC-006a：用户可在同步前查看 Diff 并选择“重译/局部修订/仅术语校正”。
- AC-007：可查看任意单位的历史版本和操作日志。
- AC-008：全局术语表可编辑，变更后可触发受影响 Unit 列表。

## 11. 风险与应对

- 风险：智能切分单位错误影响后续流程，且中途重切分成本高。
  - 应对：提供“切分预览+人工修正”必经步骤。
- 风险：回改传播造成上下文污染或大面积误改。
  - 应对：引入 Dependency Graph + Diff 审核 + 可回滚同步事件。
- 风险：策略频繁变更导致质量波动。
  - 应对：策略确认后默认锁定，变更需新版本确认。
- 风险：大面积重译导致成本失控。
  - 应对：默认优先“仅术语校正/局部修订”，重译需人工确认。

## 12. 下一步（PRD 之后）

1. 输出信息架构与页面线框（单位列表/工作区/策略审核页）。
2. 定义后端 API（导入、切分、翻译、确认、同步、回溯）。
3. 实现最小流程纵切：导入 -> 切分 -> 第1单位翻译 -> 确认回写 -> 下一单位。
