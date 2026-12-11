# AIUI LanguageModel API（拍照提问核心）

来源：yodaos-project/AIUI skills/aiui-dev/references/apis/ai.md（web_extract 抓取，2026-12-12）

## 要点

- `LanguageModel` 是单例能力面，不可构造；`availability()` 只报告宿主能否提供模型配置
- `LanguageModel.create({ initialPrompts, tools? })` 返回 session，`session.prompt(input)` 返回 `Promise<string>`
- **多模态**：`user` 消息的 `content` 可以是数组，支持 `{ type: 'text', text }` 和 `{ type: 'image_url', image_url: { url } }`
- `image_url.url` 可以是 data URL（`takePhoto()` 的 Blob 转 base64 后传入）
- `system` 只能出现在 `initialPrompts` 第一项
- `tools` 每项必须 `type: 'function'`，`function.parameters` 必须是 JSON 对象

## 示例：拍照 → 提问

```js
const session = await LanguageModel.create({
  initialPrompts: [{ role: 'system', content: '你是随身翻译官，回答要简短口语化。' }],
});
const answer = await session.prompt([
  {
    role: 'user',
    content: [
      { type: 'text', text: '这张图里是什么？用中文简短回答。' },
      { type: 'image_url', image_url: { url: dataUrl } },
    ],
  },
]);
```

## 摄像头（media.md）

- `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width, height } })` 取 video track
- `new ImageCapture(track)`，`takePhoto({ mode: 'default' | 'telephoto' | 'wide' })` 返回 Blob
- `telephoto` 适合读远处文字；`wide` 适合扫码
- 用完在 `finally` 里 `track.stop()`
- 权限：`app.json.permissions` 需声明摄像头权限（RECORD_AUDIO 之外另加）
