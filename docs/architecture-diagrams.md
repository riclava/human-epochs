# Throughline 架构图

图中展示当前的 Web / PWA 和服务端实现。接口、数据归属和产品行为见[架构设计](architecture.md)和[概要设计](agent-design.md)。

## 技术架构图

```mermaid
---
config:
  flowchart:
    nodeSpacing: 20
    rankSpacing: 32
    padding: 9
---
flowchart TB
    Web["Web / PWA<br/>React · Vite<br/>Service Worker"]
    API["Node.js / TypeScript<br/>Fastify HTTP API<br/>会话 Cookie · Zod 校验"]
    App["应用服务<br/>对话收件、发布和恢复<br/>账号、搜索与今天"]
    Domain["学习领域<br/>项目、材料、记忆<br/>目标、对话、复习"]
    Runtime["Agent 执行内核<br/>模型与工具循环<br/>原文检索、引文核验"]
    Worker["进程内后台任务<br/>摘要、记忆提取<br/>可选复习提醒"]
    DB[("PostgreSQL<br/>会话、学习记录、操作收据")]
    Adapter["模型适配器<br/>Chat Completions"]
    Model["OpenAI 兼容模型服务"]
    Push["浏览器推送服务"]

    Web <-->|"HTTP · SSE · 快照恢复"| API
    API --> App
    App -->|"当轮授权上下文"| Runtime
    App --> Domain
    App -->|"事务收件与发布"| DB
    Domain --> DB
    DB <-->|"领取任务、保存结果"| Worker
    Runtime --> Adapter
    Adapter --> Model
    Worker -->|"可选 · Web Push"| Push
```

服务端采用模块化单体。对话请求先在 PostgreSQL 事务中收件，再在事务外执行 Agent，最后事务发布结果。Web 通过 SSE 接收进度和结果，断线后读取服务端快照。

## 功能架构图

```mermaid
---
config:
  flowchart:
    nodeSpacing: 20
    rankSpacing: 32
    padding: 9
---
flowchart TB
    Workspace["Throughline 学习工作区<br/>账号设置 · 运营设置"]
    Chat["对话<br/>新建、跨端续读、搜索<br/>项目和目录"]
    Today["今天<br/>到期复习、进行中目标<br/>待确认提议"]
    Library["资料库<br/>对话、材料、学习目标<br/>个人记忆、复习"]
    Ask["普通提问与追问"]
    Explain["材料讲解与引文核对<br/>课程、文件、网页<br/>粘贴或从系统分享"]
    Practice["对话内练习<br/>作答、领取提示、查看反馈、下一题"]
    Schedule["按主题排程<br/>稍后、改期和撤销<br/>停止主题"]
    Review["复习与反馈<br/>从对话、今天或资料库开始<br/>作答、反馈、复习历史"]

    Workspace --> Chat
    Workspace --> Today
    Workspace --> Library
    Chat --> Ask
    Chat --> Explain
    Library -. "进行中的目标与授权记忆" .-> Ask
    Library -. "复用材料与关联目标" .-> Explain
    Ask -->|"从回复和会话出题"| Practice
    Explain -->|"从回复和会话出题"| Practice
    Explain -->|"可安排后续题"| Schedule
    Practice -->|"确认下次复习"| Schedule
    Schedule -->|"到期邀请"| Review
    Review -->|"作答结果影响下次间隔"| Schedule
    Review -. "查看目标下的独立作答依据" .-> Library
```

项目和目录用于整理对话。对话可以另行关联学习目标，归属的进行中目标为材料讲解提供背景。用户可从回复直接开始练习，连续出题时会避开本对话出过的题。练习后的候选题经用户确认后加入复习计划，已安排的复习可以从对话、「今天」或资料库开始。 [项目和目录](agent-design.md#项目和目录) · [主动复习](architecture.md#主动复习)
