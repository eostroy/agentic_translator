# Agentic Translator MVP

Unit级翻译后端原型（SQLite + Python），实现 PRD 主流程能力：
- 导入文本与结构化语言对
- 清洗预览与确认
- Unit 智能切分
- Prompt / Few-shot / Skills 生成与确认
- Unit 翻译（占位）
- Tag Consistency Check（脚注标记一致性）
- Unit 确认回写 memory
- 前文回改触发后续同步与 Diff 建议

## 快速开始

```bash
python3 agentic_translator/cli.py --db agentic_translator/data/app.db init
python3 agentic_translator/cli.py --db agentic_translator/data/app.db create-project demo en zh
```

## 端到端验证

```bash
python3 agentic_translator/scripts/demo_validation.py
```

该脚本会自动跑一遍主链路，并验证 Tag Consistency Check 的阻断行为。

## 真实模型翻译（可选）

默认使用 mock 翻译器。若要启用 OpenAI 兼容调用：

1. 设置环境变量（示例）：

```bash
export OPENAI_API_KEY=your_key_here
```

2. 通过 API 配置项目翻译器：

`POST /api/projects/{id}/translator-config`

```json
{
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "api_base": "https://api.openai.com/v1",
  "api_key_env": "OPENAI_API_KEY",
  "temperature": 0.2,
  "enabled": true
}
```

若配置或网络不可用，系统会自动回退到 mock 翻译器。

## 核心校验

```bash
python3 agentic_translator/scripts/run_checks.py
```

输出 `ALL_CHECKS_PASSED` 即表示主要约束通过。

## 后端启动（开发）

```bash
python3 agentic_translator/dev_server.py
```

会监控 `agentic_translator/*.py` 与 `agentic_translator/src/**/*.py`，变更后自动重启后端（端口 `8008`）。

## React 前端（Vite + Tailwind + Shadcn 风格）

目录：`agentic_translator/frontend`

启动步骤：

```bash
cd agentic_translator/frontend
npm install
npm run dev
```

默认地址：`http://127.0.0.1:5174`  
前端已配置代理到后端 `http://127.0.0.1:8008`。

可选：构建前端后由后端托管静态文件：

```bash
cd agentic_translator/frontend
npm run build
```

然后访问 `http://127.0.0.1:8008`（后端会服务 `frontend/dist`）。

## 依赖说明

- 默认无第三方依赖（`txt/json/csv` 可直接使用）。
- 可选依赖：
  - `openpyxl`：支持 `xlsx` 结构化导入
  - `python-docx`：支持 `docx` 文本导入
  - `pypdf`：支持可复制文本 `pdf` 导入
