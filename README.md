# ResearchMelon

ResearchMelon is an AI deep-research workspace that turns a topic into a structured, source-backed report through a planner-researcher-synthesizer workflow.

It combines account-based access, streaming run progress, per-user research history, and report export in one full-stack app.

---

## English

### Project Overview

ResearchMelon is a full-stack AI research assistant built for fast topic exploration and reproducible report generation.

The project focuses on a few practical goals:

- break a complex topic into actionable research tasks
- stream run progress to the UI in real time
- keep each user's runs isolated and persisted in PostgreSQL
- support runtime LLM/search settings without redeploying backend defaults

### Key Highlights

- 3-agent workflow: planner -> researcher -> synthesizer (LangGraph)
- Real-time SSE streaming for task status, source updates, summaries, and final report
- JWT auth with register/login/me endpoints and protected frontend routes
- Per-user run history with list/detail views backed by PostgreSQL
- Topic assist endpoint to polish rough topic hints before running research
- Runtime-configurable provider/model/base URL/search/retry/timeout settings
- Final report export to Markdown, Word (`.docx`), and PDF

### Tech Stack

#### Frontend

- Next.js 16 (App Router)
- React 19
- TypeScript
- Tailwind CSS 4
- Zustand
- React Markdown + remark-gfm
- React Toastify
- jsPDF + docx + file-saver

#### Backend

- FastAPI
- SQLAlchemy
- PostgreSQL
- Python 3.11
- Pydantic v2
- Uvicorn

#### AI and Research

- LangGraph
- OpenAI SDK
- DeepSeek-compatible runtime support
- DuckDuckGo Search via `ddgs`

### Project Structure

```text
ResearchMelon/
  frontend/                 Next.js frontend
    src/app/                App routes (landing, auth, workspace pages)
    src/components/         Shared UI components
    src/lib/                Auth, API helpers, exports, settings utilities
    src/proxy.ts            Route protection + auth-page redirect logic
  backend/                  FastAPI backend
    src/api/routes/         auth, health, research routes
    src/api/schemas/        request/response schemas
    src/core/               config, auth, database
    src/services/           LLM, search, LangGraph orchestration
    src/models/             workflow data models
  docker-compose.yml        PostgreSQL service for local development
  DESIGN.md                 UI design language reference
  README.md
```

### How to Run

#### Prerequisites

- Node.js 20+
- Python 3.11+
- Docker and Docker Compose

#### 1. Start PostgreSQL

```bash
docker-compose up -d
```

This starts PostgreSQL at host port `5433`.

#### 2. Configure the backend

Create `backend/.env`:

```env
HOST=0.0.0.0
PORT=8000
DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5433/research_melon
JWT_SECRET_KEY=change-me-in-production
JWT_EXPIRE_MINUTES=1440

# Optional backend defaults (can be overridden by frontend runtime settings)
LLM_PROVIDER=openai
OPENAI_MODEL=gpt-5.1-mini
OPENAI_BASE_URL=https://api.openai.com/v1
DEEPSEEK_MODEL=deepseek-chat
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
SEARCH_API=duckduckgo
MAX_PLANNING_TASKS=3
MAX_SEARCH_RESULTS=5
MAX_TASK_RETRIES=2
LLM_TIMEOUT_SECONDS=60
```

#### 3. Install backend dependencies and run API

```bash
cd backend
python -m venv venv
# Windows: .\venv\Scripts\activate
# macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
cd src
python main.py
```

Backend base URL: `http://localhost:8000`

#### 4. Configure and run frontend

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

Then start frontend:

```bash
cd frontend
npm install
npm run dev
```

Frontend URL: `http://localhost:3000`

#### 5. Use the app

1. Register or login.
2. Open **Settings** and provide your API key.
3. Start a run from **Research**.
4. Review output in **History** and export reports.

### API Summary

- `GET /health`
- `POST /auth/register`
- `POST /auth/login`
- `GET /auth/me`
- `POST /research/topic-assist`
- `POST /research` (non-streaming)
- `POST /research/stream` (SSE)
- `GET /research/history`
- `GET /research/history/{run_id}`

---

## 中文

### 项目简介

ResearchMelon 是一个 AI 深度研究工作台：输入研究主题后，系统会用 planner -> researcher -> synthesizer 三阶段流程生成结构化报告。

它把账号体系、实时流式进度、历史留存和报告导出整合在一个全栈项目中。

项目核心目标：

- 把复杂问题拆成可执行研究任务
- 通过 SSE 实时回传任务进度、来源和总结
- 按用户隔离并持久化每次研究运行记录
- 支持运行时切换模型/搜索/参数，不必改后端代码

### 特色功能

- 基于 LangGraph 的三代理工作流
- 实时流式事件（任务状态、来源更新、最终报告）
- JWT 登录注册与受保护路由
- PostgreSQL 持久化历史记录（列表 + 明细）
- 主题优化（Topic Assist）：把粗略想法改写为可研究主题
- 运行时参数配置：provider、model、base URL、搜索引擎、重试、超时
- 最终报告支持 Markdown、Word、PDF 导出

### 技术栈

#### 前端

- Next.js 16（App Router）
- React 19
- TypeScript
- Tailwind CSS 4
- Zustand
- React Markdown + remark-gfm
- React Toastify
- jsPDF / docx / file-saver

#### 后端

- FastAPI
- SQLAlchemy
- PostgreSQL
- Python 3.11
- Pydantic v2
- Uvicorn

#### AI 与检索

- LangGraph
- OpenAI SDK
- DeepSeek 兼容运行时支持
- ddgs（DuckDuckGo 搜索）

### 项目结构

```text
ResearchMelon/
  frontend/                 Next.js 前端
    src/app/                页面路由（首页、登录、工作台等）
    src/components/         公共 UI 组件
    src/lib/                认证、API、导出、设置工具
    src/proxy.ts            路由鉴权与登录页重定向
  backend/                  FastAPI 后端
    src/api/routes/         auth、health、research 路由
    src/api/schemas/        请求/响应模型
    src/core/               配置、认证、数据库
    src/services/           LLM、搜索、LangGraph 编排
    src/models/             工作流数据模型
  docker-compose.yml        本地 PostgreSQL
  DESIGN.md                 UI 设计规范
  README.md
```

### 运行方式

#### 运行前准备

- Node.js 20+
- Python 3.11+
- Docker + Docker Compose

#### 1. 启动 PostgreSQL

```bash
docker-compose up -d
```

数据库会映射到宿主机端口 `5433`。

#### 2. 配置后端

创建 `backend/.env`：

```env
HOST=0.0.0.0
PORT=8000
DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5433/research_melon
JWT_SECRET_KEY=change-me-in-production
JWT_EXPIRE_MINUTES=1440

# 可选后端默认值（可被前端运行时设置覆盖）
LLM_PROVIDER=openai
OPENAI_MODEL=gpt-5.1-mini
OPENAI_BASE_URL=https://api.openai.com/v1
DEEPSEEK_MODEL=deepseek-chat
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
SEARCH_API=duckduckgo
MAX_PLANNING_TASKS=3
MAX_SEARCH_RESULTS=5
MAX_TASK_RETRIES=2
LLM_TIMEOUT_SECONDS=60
```

#### 3. 安装后端依赖并启动

```bash
cd backend
python -m venv venv
# Windows: .\venv\Scripts\activate
# macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
cd src
python main.py
```

后端地址：`http://localhost:8000`

#### 4. 配置并启动前端

创建 `frontend/.env.local`：

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

启动前端：

```bash
cd frontend
npm install
npm run dev
```

前端地址：`http://localhost:3000`

#### 5. 使用流程

1. 注册或登录账号。
2. 在 **Settings** 填写 API Key。
3. 在 **Research** 发起研究任务。
4. 在 **History** 查看历史并导出报告。

### API 概览

- `GET /health`
- `POST /auth/register`
- `POST /auth/login`
- `GET /auth/me`
- `POST /research/topic-assist`
- `POST /research`（非流式）
- `POST /research/stream`（SSE 流式）
- `GET /research/history`
- `GET /research/history/{run_id}`
