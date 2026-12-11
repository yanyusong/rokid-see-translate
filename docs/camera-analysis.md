# 拍照 → 模型识图：社区项目做法对比与修改建议

> 范围：只读分析。分析对象是 `awesome-projects/` 下三个已下载的社区项目，外加 `aiui-upstream/samples/capabilities`（官方示例）作为旁证。
> 结论先行：**三个社区项目里没有任何一个在真机上验证过「眼镜本地 `LanguageModel` + `image_url`」**。它们要么把图片送云端（Kavi），要么根本不送模型、只做本地像素解码（Cube、qr-secret-agent）。唯一把 `takePhoto` 的字节直接拼成 `image_url` data URL 的代码是官方示例 `samples/capabilities/pages/chat/index.ink`——它和我们的写法一致，但官方文档明说默认模型是云端 `Qwen3.6-plus`，且没有任何真机证据。

---

## 0. 一句话总览

| 项目 | 拍照调用 | takePhoto 参数 | 图片格式处理 | 图片去向 | 真机证据（针对"图片进模型"） |
|---|---|---|---|---|---|
| rokid-personal-assistant (Kavi) | `pages/face/face.ink:375` 创建、`:311` 拍照 | `{ quality: 'high' }` | 不解码、不缩放；原始字节 base64 | **云端** Supabase Edge Function（`fetch` + JSON） | 无。README 明说 "Recognition never runs on the glasses"；`LanguageModel` 默认关闭 |
| Rokid_Cube_Copilot | `pages/scan/index.ink:75/80/232` 创建、`:236` 拍照 | `{ quality:'normal', width:320, height:240, size:'low', resolution:'low' }` | WebP→RGBA 纯 JS 解码（webpjs），`bypass_filtering`/`no_fancy_upsampling` 加速 | **不进模型**。本地 HSV 判色 | 无。文档明说 LanguageModel 是"云端模型"，项目未用 |
| qr-secret-agent | `pages/index/index.ink:1821` 创建、`:1864` 拍照 | 三档 profile：`极速`/`小图`/`低清`，均 `quality:'low'`，失败逐档回退 | WebP→灰度（webpjs `output:'gray'`），解析 VP8/VP8L/VP8X 头拿宽高 | **不进模型**。本地 `BarcodeDetector` + jsQR；云端仅可选调试 | 无。完全没有引用 `LanguageModel` |
| 官方 samples/capabilities/chat | `:372` 创建、`:623` 拍照 | `{ quality: 'high' }` | 不缩放；`wx.arrayBufferToBase64` 整段编码 | 本地 `LanguageModel`，`image_url` data URL | 无真机记录；文档注明默认模型为云端 |

---

## 1. 逐项目记录

### 1.1 rokid-personal-assistant（Kavi）

**拍照调用** —— `awesome-projects/rokid-personal-assistant/pages/face/face.ink`

创建相机（`:372-387`）：
```js
openCamera() {
  try {
    if (wx.media && wx.media.createCameraContext) {
      const camera = wx.media.createCameraContext();
      if (camera) return camera;
    }
  } catch (error) {
    const text = messageOf(error);
    if (/interact|gesture|user activation/i.test(text)) return 'blocked';
  }
  return this.devCamera();   // 仅在无真实相机时才触达
}
```

实际拍照（`:309-326`）：
```js
let photo;
try {
  photo = await camera.takePhoto({ quality: 'high' });
} catch (error) {
  const text = messageOf(error);
  if (/interact|gesture|user activation|InvalidState/i.test(text)) {
    this.arm('Press to look');
    return;
  }
  throw error;
}
const bytes = new Uint8Array(photo && photo.data ? photo.data : []);
if (!bytes.length) { this.fail('The camera returned an empty frame.'); return; }
this.lastPhoto = bytes;
```

**takePhoto 参数**：仅 `{ quality: 'high' }`。无 `width/height/size/resolution`，无 `enableSystemPreview`。

**图片格式处理**：**不解码、不缩放、不嗅探格式**。`utils/faceservice.js:10-13` 的注释说得很直白：

> The photo travels as base64 inside a JSON body rather than as a binary body: JSON is the one request shape proven to survive the Ink `fetch` bridge, and the ~33% size penalty is irrelevant next to the round trip.

base64 由 `utils/bytes.js:26-43` 的纯 JS `toBase64` 完成（注释 `:4-7`：`btoa`/`atob` 不在已验证的 AIUI 运行时里，`wx.arrayBufferToBase64` 会把工具模块绑死在设备上）。

**图片如何进入模型**：**不进模型**。`face.ink:348` 调 `this.service.identify(this.lastPhoto, …)`，`faceservice.js:144-148` 发 `POST {projectUrl}/functions/v1/face`，body 为 `{ mode:'identify', image: toBase64(bytes), context }`。服务端做 YuNet 检测 → SFace 向量 → pgvector 检索，返回的是文本卡片。README `:33`：

> Recognition never runs on the glasses — the photo goes to a Supabase Edge Function and comes back as an *answer*.

项目里的 `LanguageModel` 只用于**文本**意图路由，而且默认关闭。`config.example.js:21-29`：

> `LanguageModel.availability()` does not always settle — on a host without model capabilities it can hang rather than reject, and there is no `setTimeout` in the verified AIUI API surface to race it with. A hung probe strands the turn on "Checking your calendar" with no error and no network call. Probing is therefore replaced by an explicit switch: turn this on once you have confirmed the model answers on your device.

**真机踩坑（原文）**：

- 交互门控在**两个**调用点都会拦（`face.ink:313-318`）：
  > Craft's InkView hands over a perfectly good CameraContext and only then refuses with "takePhoto() is unavailable while InkView is non-interactive", so guarding the constructor alone let a raw InvalidStateError land on the card in place of a hint the wearer can act on. Both call sites need the check.
- Ink 桥不一定抛 `Error`（`face.ink:68-72`）：
  > Asking the web host for a camera rejects with a `CameraContext`, and the runtime's own conversion fails before we ever see it — which reached the card as "Error converting from js 'CameraContext' into type 'Error'", truncated mid-word.
- `fetch` 不能 abort，用 epoch 令牌丢弃过期结果（`face.ink:189-191`）。
- `AbortController` 不在已验证 API 里、`setTimeout` 不是每个 build 都有，超时只能 best-effort（`faceservice.js:50-53`）。
- 自审文档 `docs/08-project-verification.md:97-107` 指出：face 页没有 `onHide`，卡片离开视图后 `takePhoto()`/`identify()` 仍在跑；且 `onLoad → run() → capture()` 在**无手势**时就拍照，完全依赖宿主门控抛错。

---

### 1.2 Rokid_Cube_Copilot

**拍照调用** —— `awesome-projects/Rokid_Cube_Copilot/pages/scan/index.ink`

创建相机（`:73-80`）：
```js
onReady() {
  // 最佳实践：相机视图就绪(onReady)后再创建 context；预览由 <camera> 元素自动渲染
  this.cam = wx.media.createCameraContext();
  this._camInitAt = 0;
},
onShow() {
  if (!this.cam) this.cam = wx.media.createCameraContext();
```

实际拍照（`:230-238`）：
```js
captureCam() {
  this.doCapture(async () => {
    if (!this.cam) this.cam = wx.media.createCameraContext();
    if (!this.cam) throw new Error('相机不可用');
    // 顺手探测未文档化的尺寸参数（散弹：哪个被认就缩图，没认就还是480x640，无害）。
    return this.cam.takePhoto({ quality: 'normal', width: 320, height: 240, size: 'low', resolution: 'low' });
  }, '拍照');
},
```

页面模板 `:367`：`<camera class="cam" mode="normal" resolution="low" ink:if="{{ !inReview }}" bindinitdone="onCamReady" binderror="onCamError">`。

**takePhoto 参数**：`quality:'normal'` + 一组**未文档化**的尺寸参数（`width/height/size/resolution`）。注释说这是"散弹"探测，没被识别就还是 480×640。

**图片格式处理** —— WebP 解码（`:41-49`）：
```js
const DECODE_OPTS = { bypass_filtering: 1, no_fancy_upsampling: 1 };
async function decodeFrame(photo) {
  const b = new Uint8Array(photo.data);
  const mt = String(photo.mimeType || '').toLowerCase();
  const isWebp = mt.includes('webp') || (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46);
  if (isWebp) return await decodeWebP(photo.data, { decodeOpts: DECODE_OPTS });
  if (isPng(b)) return decodePng(b);
  if (isJpeg(b)) return decodeJpeg(b);
  throw new Error('未知格式 mimeType=' + (mt || '?') + ' magic=' + magicHex(b));
}
```

解码器 `lib/webp.js`：把官方 scanner 的 `webpjs.source.js` 用 `Function` 在沙箱里跑（`:22-54` 伪造 `window/document/navigator`，`setTimeout` 返回 0）；先按 magic 字节分流，VP8X 做归一化（`:163-177`），`Array.from(bytes)` 喂给 `WebPGetFeatures`（`:328-348`）；输出 RGBA 或 gray。README `:106` 记录"webp 解码 typed-array 优化后真机提速约 33%"。

**图片如何进入模型**：**不进模型**。`doCapture`（`:185-228`）解码后直接 `locateCubeLocal` + `sampleFace` 做 HSV 判色。`docs/硬件与API开发参考.md:109-110` 明确：

> 大模型 ✅ `LanguageModel`：… | **云端**模型；`tools` 仅声明、不自动回调结构化 tool call；会话非全局单例、用完 destroy
> 端侧推理 ✅ **无**。无 `createInferenceSession`、无 NPU 暴露 → 端侧跑视觉/ML 模型识别魔方不可行

**真机踩坑（原文）**：

- 真机照片是 WebP、480×640、广角（`docs/开发状态.md:130`）：
  > 真机 takePhoto=480×640 广角小图，魔方占比小、相机在左侧有视差→固定"中央66%"框框到背景(中心RGB≈白)，识别全错。
- 时延——解码慢不是 bug（`docs/开发状态.md:352-354`）：
  > 真机点拍照曾报 `Exception generated by QuickJS`，经确认是**设备处理慢（webp 大图解码耗时），非功能 bug**。…仅在拍照中状态加提示「设备处理可能较慢，请稍候」。
- 预览不可靠、只能盲拍（`docs/硬件与API开发参考.md:74`）：
  > `<camera>` 组件 🧪 仅系统预览层，JS 读不到帧；真机实测**不提供稳定实时预览**（只在拍照前后出现单帧），不能作对齐依据。
- 格式随环境变化（`docs/开发状态.md:417-418`）：
  > 扫描页拍照报 `Failed to read WebP features: bitstream-error, chunk=unknown`。Craft 的 `takePhoto` 返回 **webcam 截图(PNG/JPEG)，非 WebP**，而我只用了 `decodeWebP`。
- 光线/对焦（`docs/开发状态.md:136`）：
  > 单张实测采样仍偏暗/糊——每张魔方位置有±0.05波动+斜拿透视
- 相机/画布创建要放 `onShow`，`onReady` 不可靠（`docs/硬件与API开发参考.md:163`）。注意代码里 `onReady` 和 `onShow` 都建了 context，两者互相兜底。
- 退出前先移除 `<camera>` 释放 EGL，避免相机活动态阻塞导航（`index.ink:338`）。

---

### 1.3 qr-secret-agent（rokid-aiui-lab）

**拍照调用** —— `awesome-projects/rokid-aiui-lab/qr-secret-agent/pages/index/index.ink`

创建相机（`:1821-1847`，兼容多种挂载位置与签名）：
```js
getCameraContext() {
  if (this.cameraCtx && typeof this.cameraCtx.takePhoto === 'function') return this.cameraCtx;
  const createFromMedia = wx && wx.media && wx.media.createCameraContext;
  const createFromRoot = wx && wx.createCameraContext;
  const createFromCamera = wx && wx.camera && wx.camera.createCameraContext;
  const factory = createFromMedia || createFromRoot || createFromCamera;
  if (!factory) throw new Error('createCameraContext 不存在');
  // …依次尝试 factory.call(owner,'secretCamera',this) / (owner,'secretCamera') / (owner) / (owner,undefined,this)
```

实际拍照（`:1849-1877`，带 12s 超时、同时兼容 Promise / callback / 同步返回）：
```js
const photo = await withTimeout(new Promise((resolve, reject) => {
  let done = false;
  const finish = (fn, payload) => { if (done) return; done = true; fn(payload); };
  let ret;
  try {
    ret = camera.takePhoto(Object.assign(captureOptions, {
      success: (res) => finish(resolve, res),
      fail: (err) => finish(reject, err)
    }));
  } catch (err) { finish(reject, err); return; }
  if (ret && typeof ret.then === 'function') {
    ret.then((res) => finish(resolve, res)).catch((err) => finish(reject, err));
  }
}), 12000, 'takePhoto');
```

三档 profile（`:40-78`），逐档回退（`:1887-1903`，失败等 260ms 再试下一档）：
```js
{ name: '极速', options: { quality:'low', width:512, height:384, maxWidth:512, maxHeight:384, size:'small', resolution:'low', mode:'fast', format:'rgba', imageFormat:'rgba', output:'imageData', resultType:'imageData', dataType:'imageData', returnImageData:true } },
{ name: '小图', options: { quality:'low', width:640, height:480, maxWidth:640, maxHeight:480, size:'small', resolution:'low' } },
{ name: '低清', options: { quality: PHOTO_QUALITY } }   // PHOTO_QUALITY = 'low'
```

**图片格式处理** —— `lib/fast-barcode.js`：

- `getWebPInfoFromBytes`（`:92-108`）：不解码，直接遍历 RIFF chunk，从 `VP8X`/`VP8 `/`VP8L` 头解析宽高。
- `getImageExtFromBytes`（`:110-117`）：按 magic 分 jpg/png/webp。
- `decodeWebPGrayFromBytes`（`:119-132`）：只接受 WebP，`decodeWebP(bytes, { output:'gray', fast:true })`；`fast` 时设 `config.options.bypass_filtering = 1; no_fancy_upsampling = 1`（`webp.js:353-355`），灰度用整数权重 `(red*77 + green*150 + blue*29) >> 8`。

**图片如何进入模型**：**不进模型**。解码后交给 `BarcodeDetector`（`import { BarcodeDetector } from 'barcode'`）和本地 jsQR。项目**完全没有引用 `LanguageModel`**。云端只是可选调试路径（README `:212`："云端识别只保留为可选调试路径：传 `provider=cloud` 且传 `endpoint` 时才启用"），此时 `buildPayload`（`:2342-2353`）把 `photo.data` 用 `arrayBufferToBase64` 整段编码成 `imageBase64`。

**真机笔记（README 原文）**：

- `:206` "真机 `takePhoto` 返回 WebP 图片字节时，使用官方 `samples/scanner` 同款 `webpjs` 解码器"
- `:175` "撤回 `v1.0.17` 的降采样快扫，避免增加额外像素循环导致 8.4-8.9 秒波动"
- `:189` "识别结果底部会显示本次真实耗时、照片尺寸、文件大小、拍照/解码/扫码耗时，方便真机定位 10 秒瓶颈"
- `:199` "先把 WebP 编码字节和解析出的尺寸直接交给 `BarcodeDetector`，650ms 内命中则跳过 WebP 纯 JS 解码"；`:190` 又"关闭已证实无效的编码 WebP 快扫路径"（代码里 `ENABLE_ENCODED_FAST_PATH = false`）
- `:191` "拍照拿到照片后立即关闭相机层，避免解码阶段还看到拍后预览"

**对我们的含义**：它花了 50 多个版本与"拍照+解码 10 秒"搏斗，最后结论是**原生 `BarcodeDetector` 不吃 WebP 编码字节，必须纯 JS 解码**——这反过来说明：眼镜端**没有现成的图片解码/编码能力**可以帮我们把 WebP 转 JPEG。

---

### 1.4 旁证：官方 `samples/capabilities/pages/chat/index.ink`

这是**唯一**把 `takePhoto` 结果直接喂给 `LanguageModel` 的代码，和我们的写法几乎一样：

```js
// :525-556
const dataUrl = `data:${photoPayload.mimeType};base64,${wx.arrayBufferToBase64(arrayBuffer)}`;
return [{ role: 'user', content: [
  { type: 'text', text: instruction },
  { type: 'image_url', image_url: { url: dataUrl } },
]}];
// :623
photoPayload = await this.cameraContext.takePhoto({ quality: 'high' });
```

差异：它**信任 `mimeType`**（不嗅探）、整段 `arrayBufferToBase64`（不分块）、`toArrayBuffer` 对 view 做 `buffer.slice(byteOffset, byteOffset+byteLength)`、单例 session 复用（`ensureSession :264-279`）、拍照前先检查 `availability === 'available'`。

官方文档 `documentation/3-api/ai/language-model.md:109`：

> 所选模型必须支持图片输入。默认模型 `Qwen3.6-plus` 是图像理解模型，可以直接传图；`DeepSeek-V4-Pro` 是纯文本模型，不能传图。建议在上传前缩小尺寸并压缩图片，避免 Data URL 过大导致请求变慢或超出模型限制。

以及 `inklab/lib/caps/llm.mjs:3-5, 21-28`（从 engine.wasm 字符串表反推）：

> **宿主不发 LLM 请求，引擎自己发。** 宿主只回答"打到哪、带什么头、默认哪个模型"，之后 POST、SSE 解析、tool_call 拼装全在 wasm 里。
> apiStyle 实测唯一取值 `'openai-chat-completions'` … 引擎发的是标准 OpenAI 兼容 chat-completions

也就是说：`LanguageModel` 是一个**OpenAI 兼容的 HTTP 客户端**，`image_url` 会被原样放进 chat-completions 请求体发给 `endpoint`。所谓"本地"只是 API 在本地，模型在云端——能否识图完全取决于宿主配置的 `defaultModel` 是不是视觉模型，以及它是否接受 WebP data URL。

---

## 2. 与我们实现的差异

我们的实现：`see-translate/pages/call/photo.js` + `pages/call/index.ink:243-309`。

| # | 方面 | 我们 | 他们 | 评价 |
|---|---|---|---|---|
| 1 | 格式识别 | 文件头嗅探，只认 JPEG/PNG/WebP(VP8/VP8L/VP8X) | Cube/qr 同样嗅探；Kavi/官方 chat 信任 `mimeType` | **我们更稳**。但注意：WebP 嗅探要求 `bytes.length >= 20` 且第 12-15 字节是 `VP8 `/`VP8L`/`VP8X`——若文件头是 `VP8X` 后紧跟 `ICCP`/`ANIM` 等 chunk 仍能命中；若 RIFF 头后第一个 chunk 是其他类型（极少见）会误判为 `UNSUPPORTED_PHOTO_FORMAT` |
| 2 | base64 编码 | `wx.arrayBufferToBase64` 3072 字节分块，`slice` 出独立副本 | Kavi 纯 JS 逐 3 字节；官方 chat 整段编码 | **我们最稳**（既避开栈溢出，又避开 `btoa` 缺席）。Kavi 注释指出 `btoa/atob` 不在已验证运行时里——我们没用它，正确 |
| 3 | 尺寸/压缩 | 无。`quality:'high'`，上限 8MB，不做缩放 | qr 三档小图参数 + 低质量；Cube 也塞了尺寸参数；官方文档建议"缩小尺寸并压缩" | **潜在问题**。`quality:'high'` 在 480×640 的 WebP 上体积应该不大（qr 的日志显示低质量 640×480 只有几十 KB），但没人量过 high 的实际体积；data URL 膨胀 33% 后整段塞进 JSON 再经蓝牙链路，可能触到模型端限制 |
| 4 | 图片进模型 | 本地 `LanguageModel`，`image_url` data URL | Kavi 云端 fetch；Cube/qr 不进模型；官方 chat 同我们 | **零真机先例**（见 §4） |
| 5 | WebP 兼容兜底 | 失败后把 MIME 改成 `image/jpeg` 重试 | 无人做过 | **这是假兜底，有 bug**。字节仍是 WebP，只改 MIME 头——视觉模型若按 MIME 解码会失败得更难看；若按字节嗅探则第一次就不会失败。而且第二次 `ask` 在同一个 session 上，第一条失败的 user 消息已进历史（文档 `ai.md:178` "Input messages are appended to session history before the network request starts"），会污染上下文甚至再次触发同样的错误 |
| 6 | 会话生命周期 | 每次拍照 `LanguageModel.create` 新 session，**从不 `destroy()`** | 官方 chat 单例复用；Cube 文档"用完 destroy" | **泄漏**。每次拍照都建一个 session，`lifetime: "scene"` 下会累积 |
| 7 | `availability()` 超时 | 无超时，直接 await | Kavi `config.example.js:21-29`：`availability()` 可能**永远挂起**，且没有 `setTimeout` 可 race | **潜在 bug**。`photoBusy` 会被永久卡住，按钮 `disabled` 永远为真 |
| 8 | 交互门控错误处理 | 任何 takePhoto 异常 → `PHOTO_ERROR_HINTS[err.message] || copy.photoFailed` | Kavi 在 `createCameraContext` 和 `takePhoto` **两处**都用正则识别门控错误并给出可操作提示 | **我们不够细**。门控抛的是 `InvalidStateError`，`err.message` 不在 hint 表里，用户只会看到"没看清，请再拍一次" |
| 9 | 相机 context 生命周期 | `onLoad` 创建，永不置空；无 `<camera>` 组件 | Cube `onShow` 建、`onHide` 置 null；qr 缓存复用 | 我们和官方 chat 一样不需要 `<camera>` 组件（无预览需求），可接受；但 Cube 提到相机活动态可能阻塞导航 |
| 10 | 过期结果保护 | `if (this.unloaded) return` | Kavi epoch 令牌 + `busy` 锁；qr `exitConfirm` 检查 | 我们有 `unloaded` + `photoBusy`，基本够用 |
| 11 | 错误对象格式化 | 只读 `err?.message` | Kavi `messageOf()`：Ink 桥可能抛非 `Error`（甚至是一个 `CameraContext`），`JSON.stringify` 兜底截断 120 字 | **我们可能把 `[object Object]` 当 hint 显示** |

---

## 3. 具体修改建议（附代码）

以下均未应用（只读分析），需你确认后再改。

### 建议 1（高优先）：删掉"改 MIME 重试"的假兜底，改为显式记录格式并降级提示

**依据**：`ai.md:178`（prompt 输入在请求前就进 session 历史）；`language-model.md:109`（模型必须支持图片输入；MIME 不是决定因素，模型能力才是）；qr-secret-agent README `:190/199`（原生组件不吃 WebP 编码字节，反复试无效路径只是浪费）。

`pages/call/index.ink:272-290` 替换为：
```js
const ask = () =>
  session.prompt([{
    role: 'user',
    content: [
      { type: 'text', text: question },
      { type: 'image_url', image_url: { url: dataUrl } },
    ],
  }]);
const answer = await ask();
```
并在 `catch` 里对 `LLM` 相关错误给出独立提示："当前模型不支持看图"（新增 hint key `LLM_NO_VISION`）。

### 建议 2（高优先）：`availability()` 加超时，复用并销毁 session

**依据**：Kavi `config.example.js:21-29`（`availability()` 可能挂起、无 `setTimeout` 可 race——他们索性默认关闭）；Cube `硬件与API开发参考.md:109`（"会话非全局单例、用完 destroy"）；官方 chat `:264-279`（单例复用）。

```js
// photo.js 新增
const LM_PROBE_TIMEOUT_MS = 4000;
export function probeLanguageModel(LanguageModel, timeoutMs = LM_PROBE_TIMEOUT_MS) {
  const probe = Promise.resolve()
    .then(() => LanguageModel.availability())
    .catch(() => 'unavailable');
  if (typeof setTimeout !== 'function') return probe;   // Kavi：有的 build 没有 setTimeout
  return Promise.race([
    probe,
    new Promise((resolve) => setTimeout(() => resolve('unavailable'), timeoutMs)),
  ]);
}
```
```js
// index.ink takePhotoAndAsk 内
const availability = await probeLanguageModel(LanguageModel);
if (availability !== 'available') throw new Error('LLM_UNAVAILABLE');
...
const session = await LanguageModel.create({ initialPrompts: [/* 同前 */] });
try {
  answer = await ask();
} finally {
  try { session.destroy(); } catch (_) {}
}
```
注意：Kavi 提到 `setTimeout` 不一定存在，所以超时是 best-effort；但至少不会因为 `availability()` reject 而卡死（`.catch` 兜住）。

### 建议 3（中优先）：用 `quality:'normal'` + 低分辨率参数，把 data URL 压小

**依据**：Cube `pages/scan/index.ink:236`（`quality:'normal'` + `width/height/size/resolution`），qr `:40-78`（三档全部 `quality:'low'`，最小 512×384）；`language-model.md:109`（"建议在上传前缩小尺寸并压缩图片"）。官方 `media.md:263-274` 记录 `ImageCapture.takePhoto` 支持 `mode/quality/enableSystemPreview`，但对 `wx` 版 `takePhoto` 只确认 `data/mimeType` 两个字段，并警告"Do not assume browser or WeChat-compatible option coverage beyond what is explicitly documented here"——所以尺寸参数属于**无害散弹**（Cube 的注释原话："哪个被认就缩图，没认就还是480x640，无害"）。

```js
// photo.js
const photo = await cameraCtx.takePhoto({
  quality: 'normal',
  width: 1280, height: 960, maxWidth: 1280, maxHeight: 960, size: 'small', resolution: 'medium',
});
```
翻译场景要看清外文文字，分辨率不能太低；`qr` 的"小图"档 640×480 对二维码够用，对文字偏小，所以取 1280×960 作为折中，`quality` 从 `high` 降为 `normal`。先在真机量一次体积（把 `size` 打到日志），再决定是否进一步降。

### 建议 4（中优先）：交互门控错误单独识别，给出"请单击镜腿/点击屏幕再拍"的提示

**依据**：Kavi `face.ink:313-325`（门控在 `takePhoto` 处也会抛，要单独识别）；Cube `aiui-kb/60-repo-devtools-skill.md:105`（`camera.takePhoto` 要求 InkView 处于 interactive 态，否则抛错）；`wx.md:335-340`。

```js
// photo.js 追加导出
export function isInteractionGateError(err) {
  const text = err && typeof err === 'object' && err.message
    ? String(err.message)
    : safeStringify(err);
  return /interact|gesture|user activation|InvalidState|non-interactive/i.test(text);
}
function safeStringify(err) {
  try { return JSON.stringify(err).slice(0, 120); } catch (_) { return String(err || ''); }
}
```
```js
// index.ink catch 内
} catch (err) {
  if (isInteractionGateError(err)) { this.setPhotoStatus('请先单击镜腿或点一下屏幕，再拍照'); return; }
  const hint = PHOTO_ERROR_HINTS[err?.message] || copy.photoFailed;
  ...
```
同时 `PHOTO_ERROR_HINTS` 增加 `LLM_NO_VISION: '当前模型不支持看图，请换用支持图片的模型'`。

### 建议 5（低优先）：放宽 WebP 嗅探，并记录实际格式/体积到日志

**依据**：Cube `lib/webp.js:163-177`（先读 RIFF chunk 类型再决定归一化）；qr `fast-barcode.js:92-117`（不靠 chunk 类型，只认 `RIFF....WEBP`）；Cube `开发状态.md:417-418`（Craft 返回 PNG/JPEG，真机返回 WebP）。

```js
// sniffMime 内 webp 分支改为
if (bytes.length >= 12 && tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'image/webp';
```
并在 `capturePhotoDataUrl` 返回前 `console.log('[photo] ' + mime + ' ' + bytes.length + 'B')`——真机第一次跑就能拿到"格式+体积"这两个关键数字。

### 建议 6（低优先）：拍照期间不要让 `<camera>` 常驻；`onHide` 置空 context

**依据**：Cube `index.ink:92-96`（`onHide` 置 `this.cam = null`）、`:338`（退出前移除相机避免 EGL 阻塞导航）。我们目前没有 `<camera>` 组件，所以只需在 `onHide` 把 `this.cameraCtx = null`，`onShow` 懒重建即可——现有 `takePhotoAndAsk` 里已有 `if (!this.cameraCtx) this.cameraCtx = …` 的重建逻辑，改动一行。

---

## 4. 关键问题：本地 `LanguageModel` 的 `image_url` 有没有真机验证证据？

**没有。** 证据链如下：

1. **三个社区项目都不走这条路。**
   - Kavi：README `:33` "Recognition never runs on the glasses"；`LanguageModel` 默认关闭（`config.example.js:30 useLanguageModel: false`），只用于文本。
   - Cube：`硬件与API开发参考.md:109` 把 `LanguageModel` 标为"**云端**模型"，项目完全没用它处理图片。
   - qr-secret-agent：源码里**零处** `LanguageModel` / `image_url`。
   - 整个 `awesome-projects/` 目录里，代码文件含 `image_url` 的只有 `inklab/lib/caps/llm.mjs`——那是浏览器**模拟器**，且只把 `image_url` 压成 `<IMG:长度>` 占位符（`:136-137`），根本不发图。
2. **唯一把 takePhoto 字节喂给 `image_url` 的是官方示例 `samples/capabilities/pages/chat/index.ink:538-555`**，写法与我们相同。但：(a) 它信任 `mimeType`、不做任何格式处理，说明官方也没考虑 WebP 兼容；(b) 配套文档 `language-model.md:109` 说默认模型 `Qwen3.6-plus` 是云端图像理解模型——所谓"本地 LanguageModel"其实是本地 API 壳 + 云端 OpenAI 兼容端点（`inklab/lib/caps/llm.mjs:3-5, 21-26` 从 wasm 字符串表证实）；(c) 没有任何真机日志/截图证明这条路在眼镜上跑通过。
3. **WebP 是额外风险**：qr-secret-agent 用 50 个版本证明眼镜原生 `BarcodeDetector` **不吃** WebP 编码字节；云端视觉模型对 `data:image/webp;base64,…` 的支持因厂商而异（通义、OpenAI 支持 WebP；部分 OpenAI 兼容端点只认 JPEG/PNG）。而眼镜端**没有可用的图片转码能力**（无 WASM、无 `createImageBitmap` 对 WebP 的保证、无 JPEG 编码器），我们的"改 MIME 重试"解决不了这个问题。

**最可行的替代路径（按推荐顺序）**：

- **A. 先做一次 1 分钟真机探针，再决定架构**。加一行日志打出 `mime + size`，然后用一张已知内容的图跑一次 `session.prompt([image_url])`，看回答是否描述了画面。若宿主默认模型是 `Qwen3.6-plus` 这类视觉模型且接受 WebP data URL，现有方案直接成立；若报错或答非所问，立刻切 B。
- **B. 云端视觉兜底（Kavi 模式）**：复用现有 `configuration.backendURL` 的 HTTP 后端，`fetch` POST JSON `{ image: base64, mime, question }`，服务端调用视觉模型并把文字答案返回，眼镜端只做 TTS 播报。Kavi `faceservice.js` 已验证"`fetch` + JSON + base64"是在 Ink `fetch` 桥上能存活的请求形态；注意 Cube `硬件与API开发参考.md:133` 的警告："眼镜上 HTTPS 经蓝牙→手机 App 链路承载 → 有额外延迟、受弱网影响；做云端方案要容忍秒级 RTT、加超时与离线兜底"。
- **C. 混合**：`availability()==='available'` 先试本地 `image_url`，捕获到与图片相关的错误（HTTP 400 / "image"/"unsupported" 等关键字）时自动走 B，并在 UI 上提示"已切云端"。这样既不错过本地模型可用的情况，也不会在真机上白屏。

无论选哪条，**先落建议 1 和建议 2**——它们修的是与架构无关的确定性 bug（session 泄漏、`availability()` 挂起、假 MIME 重试污染上下文）。

---

## 附：本报告引用的文件与行号

- `awesome-projects/rokid-personal-assistant/pages/face/face.ink`：`:68-83`（messageOf）、`:189-191`（epoch）、`:282-366`（capture）、`:372-387`（openCamera）
- `awesome-projects/rokid-personal-assistant/utils/faceservice.js`：`:10-13`、`:50-60`、`:144-148`
- `awesome-projects/rokid-personal-assistant/utils/bytes.js`：`:4-7`、`:26-43`
- `awesome-projects/rokid-personal-assistant/config.example.js`：`:19-30`、`:141-150`
- `awesome-projects/rokid-personal-assistant/README.md`：`:33`、`:80`
- `awesome-projects/Rokid_Cube_Copilot/pages/scan/index.ink`：`:36-49`、`:73-96`、`:185-238`、`:338`
- `awesome-projects/Rokid_Cube_Copilot/lib/webp.js`：`:22-54`、`:163-177`、`:318-348`
- `awesome-projects/Rokid_Cube_Copilot/docs/硬件与API开发参考.md`：`:71-77`、`:109-110`、`:133`、`:163`、`:194-203`
- `awesome-projects/Rokid_Cube_Copilot/docs/开发状态.md`：`:130-136`、`:352-354`、`:417-423`
- `awesome-projects/rokid-aiui-lab/qr-secret-agent/pages/index/index.ink`：`:35-78`、`:1821-1903`、`:1933-1972`、`:2124-2154`、`:2342-2353`
- `awesome-projects/rokid-aiui-lab/qr-secret-agent/lib/fast-barcode.js`：`:19-32`、`:92-132`
- `awesome-projects/rokid-aiui-lab/qr-secret-agent/README.md`：`:175-212`
- `aiui-upstream/samples/capabilities/pages/chat/index.ink`：`:68-76`、`:264-279`、`:525-556`、`:592-636`
- `aiui-upstream/documentation/3-api/ai/language-model.md`：`:47-109`
- `awesome-projects/inklab/lib/caps/llm.mjs`：`:3-28`、`:134-137`
- `see-translate/.claude/skills/aiui-dev/references/apis/{ai.md,media.md,wx.md}`：`ai.md:178`、`media.md:259-274`、`wx.md:191-207,315-341`
- 我们的实现：`see-translate/pages/call/photo.js`（全文 60 行）、`see-translate/pages/call/index.ink:36-63,243-309`
