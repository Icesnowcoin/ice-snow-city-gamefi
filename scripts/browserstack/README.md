# BrowserStack 真实移动浏览器验收

这个目录提供 Ice Snow City 的 BrowserStack Playwright 功能烟测。它连接 BrowserStack 的真实 Android Chrome 和 iOS Safari，不接受 WASM 静默 fallback，也不把桌面仿真结果当作真机结果。

## 安全配置

不要把账号、Access Key 或任何 Token 写入代码、`.env`、截图或聊天消息。先在当前 Shell 或 CI Secret 中设置：

```bash
export BROWSERSTACK_USERNAME='你的 BrowserStack 用户名'
export BROWSERSTACK_ACCESS_KEY='你的 BrowserStack Access Key'
```

如果测试部署后的正式网站，不需要 BrowserStack Local。若测试本地或私有 URL，先安装并启动 BrowserStack Local，再设置：

```bash
export BS_LOCAL=true
export BS_LOCAL_IDENTIFIER=ice-snow-city-local
```

## 运行

先执行不联网的配置检查：

```bash
pnpm test:browserstack -- --dry-run
```

只测 Android：

```bash
BS_DEVICE_SET=android pnpm test:browserstack
```

只测 iPhone：

```bash
BS_DEVICE_SET=ios pnpm test:browserstack
```

两类设备都测：

```bash
pnpm test:browserstack
```

默认 URL 是 `https://icesnowbg-qmt32hr7.manus.space/game`。也可以指定其他公开部署：

```bash
ISC_GAME_URL='https://example.com/game' pnpm test:browserstack
```

设备型号和系统版本可以通过环境变量覆盖：

```bash
BS_ANDROID_DEVICE='Google Pixel 8' BS_ANDROID_OS='14.0' \\
BS_IOS_DEVICE='iPhone 15' BS_IOS_OS='17' \\
pnpm test:browserstack
```

测试结束后会写入 `artifacts/browserstack/mobile-web-smoke.json`；失败时会额外写入对应设备截图。`artifacts/` 不应提交到仓库。

## 当前烟测覆盖

脚本会等待真实城市网格画布，阻断“无法启动真实城市模拟”的 WASM 页面；检查城市建设工具是否启用；选择住宅、商业和工业工具；在画布上执行点按；执行拖拽；打开供电供水覆盖层；监听页面错误；最后通过 BrowserStack executor 将会话标记为 passed 或 failed。

这是功能烟测，不是正式 FPS/内存门禁。正式性能验收仍须按 `docs/REAL_DEVICE_PERFORMANCE_COLLECTION_GUIDE_2026-09-06.md` 采集 baseline/snow、P95、掉帧率、内存口径和原始附件。

## 官方连接方式

脚本采用 BrowserStack 官方 Playwright CDP WebSocket 连接方式，并通过 `browserstack_executor` 回传测试状态：

- https://www.browserstack.com/docs/automate/playwright/playwright-capabilities
- https://www.browserstack.com/docs/automate/playwright/mark-test-status
- https://www.browserstack.com/docs/automate/playwright/playwright-android/nodejs
