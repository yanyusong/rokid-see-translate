# 随身翻译官（See & Translate）— Rokid 黑客松·深圳站

AI 眼镜上的「看到就能问、听到就能翻」语音助手。基于 Rokid AIUI 框架 + 声网对话式 AI 引擎。

## 比赛硬约束（不可违背）

- **必须用声网对话式 AI 引擎**：评分占 20%，不用直接 0 分且不能进 Top3
- **真机录屏**：提交视频必须是 Rokid Glasses 真机运行画面
- **单人作战**，Day1 16:00 前交初版 1 分钟录屏，Day2 14:00 前交终版
- 评分：创意 30 + Rokid 技术 20 + 声网技术 20 + 应用价值 30

## 技术架构

```
┌─────────────────────────────────────────────┐
│ Rokid Glasses (AIUI Agent, Ink runtime)     │
│                                             │
│  pages/call/index.ink  ← 语音对话主界面     │
│    ├─ agora-aiui-sdk VoiceSession (WHIP)    │
│    ├─ Agent Worker: transcripts.js (RTM)    │
│    └─ 拍照 → LanguageModel 多模态 (本地)    │
│                                             │
│  后端（声网中国）: examples/server           │
│    签 token → 启动 Conversational AI pipeline│
└─────────────────────────────────────────────┘
```

- **语音线**：声网 AI Studio 建 pipeline（ASR + LLM + TTS，中文）→ Agent 用 `@yodaos-pkg/agora-aiui-sdk` 的 `createAgoraVoiceSession` 连 WHIP → RTM 收实时字幕
- **视觉线**：眼镜 `takePhoto()` → base64 → AIUI 本地 `LanguageModel.prompt([{image_url}])` → 结果用 `SpeechSynthesis` 播报（或拼进下一轮语音上下文）

## 目录

- `app.json` / `app.js` — AIUI 入口，注册 pages、permissions、agentWorkers
- `pages/call/index.ink` — 主界面（语音球 + 字幕 + 控制）
- `pages/call/presentation.js` / `copy.js` / `tools.js` — 展示逻辑、中英文案、本地工具
- `workers/transcripts.js` — RTM Worker，接收云端实时对话文字
- `configuration.js` — 后端地址、provider、鉴权（**不要提交真实 token**）
- `server-reference/` — 声网参考后端（Node 22+），现场填 `.env.shengwang` 后 `npm run example:server:cn`
- `.claude/skills/aiui-dev/` — AIUI 开发规范（Rokid 官方 skill），**改代码前必读**

## AIUI 开发铁律（来自官方 skill）

- 用 `export default { ... }` 注册 Page/Widget/Worker，**不要** `Page()` `App()`
- `.ink` 文件 = `<script setup>` + `<page>` + `<style>`
- 所有 Page/Widget/Worker 必须在 `app.json` 声明；权限写在 `app.json.permissions`
- 用 `this.setData()` 更新数据绑定
- API 用法**必须查 `.claude/skills/aiui-dev/references/apis/`**，不要猜（不是浏览器也不是微信小程序）
- 摄像头：`wx.media.createCameraContext()` → `ctx.takePhoto({ quality: 'high' })`，返回 `{ data: ArrayBuffer, mimeType }`（可能是 webp）。**takePhoto 必须在用户点击的同步调用链里调用，前面不能有 await**
- 多模态：`LanguageModel.create({ initialPrompts })` → `session.prompt([{ type:'image_url', image_url:{url} }])`
- 眼镜是单绿屏（monochrome-green），样式遵循 `references/design/monochrome-green.md`

## 现场配置步骤（需要账号，只能现场做）

1. Rokid 开发者账号登录 https://aiui.rokid.com/ → 本地导入本项目文件夹
2. 声网中国控制台建项目，开通「对话式 AI 引擎」+「Signaling」+ 双向 WHIP
3. 声网 AI Studio 建 pipeline（中文 ASR/LLM/TTS），发布，记下 pipeline_id
4. `cp server-reference/.env.example server-reference/.env.shengwang`，填 APP_ID/CERT/PIPELINE_ID/WHIP_URL
5. 后端部署到公网 HTTPS（眼镜访问不到 127.0.0.1），改 `configuration.js` 的 `backendURL`
6. Studio「构建与提审」→ AIX 打包 → Rokid AI App 更新眼镜资源包 → 语音唤起测试

## 命令

```bash
# 后端（声网中国）
cd server-reference && cp .env.example .env.shengwang  # 填好后
npm run example:server:cn

# 本地 Ink 预览（需要 ink-open）
ink-open . --networking-transport native --permission-checks
```
