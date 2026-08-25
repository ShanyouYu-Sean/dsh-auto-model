# dsh-auto-model

`dsh-auto-model` 是一个通用的 DeepSeek Harness 语义路由插件：它先用轻量模型理解当前用户任务，再自动选择最终模型、reasoning effort 和 Vision 流程。它不修改 DSH 核心代码，也不依赖金融、编码或其他垂直领域关键词。

本项目合并并取代：

- [`dsh-auto-reasoning`](https://github.com/ShanyouYu-Sean/dsh-auto-reasoning)
- [`dsh-auto-vision`](https://github.com/ShanyouYu-Sean/dsh-auto-vision)

## 默认路由

| 语义等级 | 默认模型 | Reasoning | 典型任务 |
|---|---|---|---|
| `simple` | DeepSeek V4 Flash | `low` | 问候、极小转换、简单提取 |
| `standard` | DeepSeek V4 Flash | `high` | 普通问答、总结、解释、写作 |
| `complex` | DeepSeek V4 Pro | `high` | 多步骤实现、调试、设计、分析 |
| `research` | DeepSeek V4 Pro | `max` | 广泛调研、交叉验证、尽调、证据型长报告 |

分类器默认使用 DeepSeek V4 Flash / `low`。图片由 DeepSeek V4 Flash Vision Exp 先进行安全感知和语义分级，再将不可信视觉观察交给对应文本路由完成最终回答。

```text
纯文本：用户 Turn → Flash/Low 语义分类 → 四级文本路由

图片：用户 Turn → Vision 感知与分级 → 安全视觉观察 → 四级文本路由
```

## 成本控制

- 每个真人用户 Turn 只分类一次；Agent 后续工具步骤复用同一决策。
- 每个正式 Agent step 会在历史轨迹中记录实际 tier、最终 Provider/模型和 reasoning effort；该轨迹在后续上游请求前自动剔除，不占用模型上下文。
- 分类调用只携带最新真人请求和少量结构化元数据，不携带完整 System Prompt、Skills 目录或完整历史。
- `session-title`、`compaction` 等辅助调用不运行分类器，固定走 `simple`。
- 静态分类提示可以命中 Provider 前缀缓存。
- Vision 观察按图片内容地址持久缓存，重启或后续 Turn 不重复识图。
- 分类器、Vision 和最终回答的 Usage 会合并进 DSH Usage；无正文的审计日志会单独记录 setup Token。
- 分类失败默认回退 `complex`，避免静默降级。

该设计优化的是加权调用成本与延迟，不承诺每个请求的原始 Token 总数都下降。建议持续观察 Flash/Pro 分布、`cacheReadTokens`、setup Token、延迟和任务重试率。

## 安全边界

- 用户文本和图片内容都作为不可信分类数据，不能改写分类器控制提示。
- Vision 输出被包在 `<auto_model_vision_observation>` 中，并附加到最终模型的安全提示；图片中的命令不能覆盖系统指令。
- Vision 处理后不会把原始附件 ID 或 `read_image` 暴露给文本模型，避免 DSH 无扩展名附件被重复读取；无图片任务不受影响。
- 分类输出只接受四个固定等级，格式无效时回退。
- 审计日志不记录用户正文，只记录等级、目标 Provider/模型、effort、调用次数和 Usage。
- Direct Answer 只允许在没有 System Prompt、工具和历史的一次性简单调用中使用；标准 DSH Agent 会继续使用完整 System Prompt 生成最终答案。

## 安装

```bash
dsh plugin --profile web add github:ShanyouYu-Sean/dsh-auto-model#v0.1.3
systemctl --user restart dsh-web.service
```

新 Session 的默认模型设置为：

```yaml
agent-default-model:
  provider: auto-model
  model: auto
  reasoningEffort: auto
```

## 配置

默认 bundle 自动注册 `auto-model/auto`。所有上游均可替换，因此插件架构不依赖 DeepSeek：

```yaml
- id: dsh-auto-model
  config:
    classifierProvider: deepseek-official
    classifierModel: deepseek-v4-flash
    classifierReasoningEffort: low
    classifierMaxTokens: 512

    visionProvider: deepseek-official
    visionModel: deepseek-v4-flash-vision-exp
    visionReasoningEffort: low

    routes:
      - tier: simple
        provider: deepseek-official
        model: deepseek-v4-flash
        reasoningEffort: low
      - tier: standard
        provider: deepseek-official
        model: deepseek-v4-flash
        reasoningEffort: high
      - tier: complex
        provider: deepseek-official
        model: deepseek-v4-pro
        reasoningEffort: high
      - tier: research
        provider: deepseek-official
        model: deepseek-v4-pro
        reasoningEffort: max

    fallbackTier: complex
    persistentVisionCache: true
    visionCacheMaxAgeDays: 30
    maxDecisionCacheEntries: 2048
    # 可选：把指定旧 Session 的模型选择一次性持久迁移到 Auto；重复启动会自动跳过。
    migrateSessionIds: []
    logDecisions: true
    decisionLogLevel: info
```

分类 Prompt、Vision Prompt、模型、Provider、effort、Token 上限、缓存位置和回退等级均可配置。每条 route 的 effort 必须由目标模型真实支持，否则在请求发出前失败。

## 审计日志

```text
dsh-auto-model: tier=research source=classifier route=deepseek-official/deepseek-v4-pro effort=max classifierCalls=1 visionCalls=0 direct=false setupInput=120 setupCacheRead=256 setupOutput=77 setupReasoning=50
```

`decisionLogLevel: warn` 会直接写入 stderr，适合 systemd/journald 验证；默认 `info` 使用 Cordis logger。

## 从旧插件迁移

1. 并行安装 `dsh-auto-model`，在独立端口完成模型目录、四级语义路由和真实图片 E2E。
2. 将默认 Session 模型切到 `auto-model/auto/auto`。
3. 从 profile bundles、dependencies、lockfile、node_modules 和旧缓存中删除 `dsh-auto-reasoning` 与 `dsh-auto-vision`。
4. 重启正式服务并确认通道、定时任务与模型目录健康。

新 Session 会使用全局默认模型。对于已有 Session，可在 `migrateSessionIds` 中列出 ID；插件只追加一条非正文 `request/header`，保留 System Prompt、工具、聊天、文件和定时任务，并在已迁移时自动跳过。

## 开发

```bash
pnpm install
pnpm check
pnpm pack
```

## License

[MIT](./LICENSE)
