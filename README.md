# ResearchMelon

An AI-agent research workspace built for real-world investigation workflows, not one-shot chat answers.

ResearchMelon turns a topic into an auditable pipeline: plan tasks, run parallel research, synthesize a source-backed report, and keep the process visible through resilient streaming.

---

## English

### Portfolio Pitch

ResearchMelon is a full-stack AI product that demonstrates how to move from “LLM demo” to “production-minded agent workflow.”

It combines structured planning, human approval, evidence grounding, and stream recovery into one end-to-end system.

### Why It Stands Out

- Multi-agent workflow with clear responsibility boundaries:
  - `planner -> researcher -> synthesizer`
- LangGraph orchestration in backend workflow:
  - graph nodes: `plan -> research -> synthesize`
- Human-in-the-loop execution:
  - users can edit/approve tasks before running
- Evidence-first research pipeline:
  - source deduplication
  - page excerpt enrichment
  - citation validation
  - source credibility scoring
  - Evidence Mapping (`claim -> sources`)
- Runtime quality controls (dual dimension):
  - `source_credibility_threshold` + `filter_by_source_credibility`
  - `claim_confidence_threshold` + `filter_by_claim_confidence`
- Reliable streaming UX:
  - incremental `task_summary_chunk`
  - SSE heartbeat
  - auto resume by `run_id`
  - connection state visibility

### Product Capabilities

- Topic assist and structured task planning
- Parallel task research with live status updates
- Source-aware final report synthesis
- History replay for completed runs
- Export final report to Markdown, Word (`.docx`), and PDF

### System Design Snapshot

- Frontend: Next.js 16, React 19, TypeScript, Tailwind CSS 4
- Backend: FastAPI, SQLAlchemy, PostgreSQL, Pydantic v2
- AI Layer: LangGraph orchestration, OpenAI/DeepSeek-compatible LLM client, DuckDuckGo (`ddgs`) search

### Project Structure

```text
ResearchMelon/
  frontend/
    src/app/
    src/components/
    src/lib/
  backend/
    src/api/routes/
    src/api/schemas/
    src/services/
    src/models/
    src/core/
  README.md
```

### Quick Start

1. Start PostgreSQL

```bash
docker-compose up -d
```

2. Configure backend env (`backend/.env`)

```env
HOST=0.0.0.0
PORT=8000
DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5433/research_melon
JWT_SECRET_KEY=change-me-in-production
JWT_EXPIRE_MINUTES=1440

LLM_PROVIDER=openai
OPENAI_MODEL=gpt-5.4-mini
OPENAI_BASE_URL=https://api.openai.com/v1
DEEPSEEK_MODEL=deepseek-chat
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
SEARCH_API=duckduckgo

MAX_PLANNING_TASKS=3
MAX_SEARCH_RESULTS=5
MAX_TASK_RETRIES=2
LLM_TIMEOUT_SECONDS=60
SSE_HEARTBEAT_SECONDS=10
RESEARCHER_MAX_CONCURRENCY=4
SOURCE_CREDIBILITY_THRESHOLD=0.55
CLAIM_CONFIDENCE_THRESHOLD=0.55
FILTER_BY_SOURCE_CREDIBILITY=false
FILTER_BY_CLAIM_CONFIDENCE=false
```

3. Run backend

```bash
cd backend
python -m venv venv
# Windows: .\venv\Scripts\activate
# macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
cd src
python main.py
```

4. Configure frontend env (`frontend/.env.local`)

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

5. Run frontend

```bash
cd frontend
npm install
npm run dev
```

### Core APIs

- `POST /research/topic-assist`
- `POST /research/plan`
- `POST /research`
- `POST /research/stream`
- `GET /research/stream/resume/{run_id}`
- `GET /research/history`
- `GET /research/history/{run_id}`
- `DELETE /research/history/{run_id}`

---

## 中文

### 项目定位

ResearchMelon 是一个面向真实研究场景的 AI Agent 工作台，不是一次性问答页面。

它把“输入主题”变成一条可审阅、可追踪、可恢复的研究流水线。

### 核心亮点

- 多 Agent 分工清晰：`planner -> researcher -> synthesizer`
- 后端采用 LangGraph 编排：`plan -> research -> synthesize`
- 人工审批机制：任务可编辑后再执行
- 证据优先：来源去重、页面摘录、引用校验、来源可信度评分、Evidence Mapping
- 运行时质量治理（双维度）：
  - 来源维：`source_credibility_threshold` + `filter_by_source_credibility`
  - 结论维：`claim_confidence_threshold` + `filter_by_claim_confidence`
- 流式稳定性：增量输出、SSE 心跳、断线恢复、连接状态可视化

### 主要能力

- Topic 辅助优化与任务规划
- 并行任务研究与实时状态反馈
- 基于来源证据的最终报告生成
- 历史运行回放
- 报告导出（Markdown / Word / PDF）

### 技术栈

- 前端：Next.js 16、React 19、TypeScript、Tailwind CSS 4
- 后端：FastAPI、SQLAlchemy、PostgreSQL、Pydantic v2
- AI：LangGraph 编排、OpenAI/DeepSeek 兼容调用、DuckDuckGo 检索

### 快速启动

1. 启动数据库：`docker-compose up -d`
2. 配置后端环境变量：`backend/.env`
3. 启动后端服务：`python main.py`
4. 配置前端环境变量：`frontend/.env.local`
5. 启动前端服务：`npm run dev`

详细命令见英文部分 Quick Start。
