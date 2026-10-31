# Ice Snow City 云测真机验收可行性评估

**日期：** 2026-10-20  
**结论：** 可以使用云测继续验收，但云测只能验证真实手机浏览器上的实际运行与交互，不能替代项目当前已经定义的全部性能证据。当前最合适的路线是 BrowserStack Automate 的真实移动浏览器测试，辅以 Appium；不要把当前 Playwright/Chromium 移动模拟结果当作真机结果。

## 当前项目状态

项目是 React/Vite 的移动 Web 游戏，不是已经打包好的原生 iOS/Android 应用。现有 `scripts/smokeMobileTouch.py` 使用 Playwright 的 Chromium 移动设备仿真，脚本自身也明确写着“不是 iOS/Android 真机证据”。它适合验证 DOM、点击、拖拽、长按和页面错误，不足以证明真实 Safari/Chrome、WebGL GPU、系统内存、热降频或设备崩溃情况。

项目现有 `scripts/analyze_real_device_performance.py` 已经支持 `ios-real` 与 `android-real` 来源，并要求设备型号、浏览器、渲染器、FPS、平均帧时间、P95、掉帧率、帧数和采样时长。现有性能指南要求横屏、同一构建、baseline/snow 对照、每个条件至少 3 次、保留原始 JSON 和录屏/Timeline/Trace 附件。这个数据契约可以直接承接云测结果，但云测平台不会自动替项目生成完整的 `SnowLayerPerfReport`；仍需要一个采集适配层把页面内帧时间和设备元数据整理为项目 JSON。

当前会话没有发现已启用的 BrowserStack、Sauce Labs、LambdaTest、HeadSpin 或 Appium 连接器，因此现在不能直接替用户启动云测任务，也没有真实设备结果可提交。当前阶段应保持 `real-device-pending`，不能用模拟器或云端截图伪造通过结论。

## 云测方案判断

### 首选：BrowserStack Automate + 真实移动浏览器

这条路线最适合当前项目，因为项目交付物是网页。BrowserStack Automate 官方说明支持真实移动浏览器和 iOS/Android 浏览器组合，并提供性能指标、日志和测试报告。[1] 测试目标应直接指向部署后的 `/game` URL，覆盖真实 iPhone Safari 和 Android Chrome，而不是上传 APK/IPA。

建议第一批设备只选 2 台，先减少变量：一台较新的 iPhone Safari 和一台中端 Android Chrome。通过后再扩展到低端 Android。需要固定横屏窗口，等待 WASM、雪图块和地图初始化，再执行同一套建造、拖拽、推进、刷新恢复流程。

### Appium：适合作为自动化执行层，不是设备来源本身

Appium 官方驱动列表显示，Safari 驱动支持移动 Safari，UiAutomator2 支持 Android Web 模式，XCUITest 支持 iOS/iPadOS Web 模式。[2] Appium 的能力配置至少需要 `platformName`、`appium:automationName`，并可以指定 `browserName`、设备型号和系统版本。[3]

因此 Appium 可以承担点击、滑动、长按、横屏和页面断言。真实设备仍需来自 BrowserStack 等设备云，或本地接入的真实 iPhone/Android。Appium 本身不会提供设备、GPU、温度或完整内存结论。

### 不建议当前优先使用 BrowserStack App Automate

App Automate 更偏向上传并测试原生或混合移动应用。当前项目还没有稳定的 APK/IPA 发布物，直接走 App Automate 会把问题转移到打包、WebView、签名和应用上传链路。除非后续明确要把游戏包装成 Capacitor/React Native 应用，否则应先使用 BrowserStack Automate 的移动 Web 浏览器能力。

## 必须补齐的验收适配

现有性能分析脚本可以继续复用，但至少要补一个云测采集入口，输出下面这些字段：`source`、`platform`、`model`、`os`、`browser`、`renderer`、`devicePixelRatio`、`orientation`、`commitSha`、`mode`、`quality`、`engineFps`、`averageFrameMs`、`p95FrameMs`、`droppedFrameRatio`、`frames`、`durationMs`、`peakObservedMb` 和附件路径。

网页侧应在测试模式暴露一个不影响正式玩家的采样接口：预热 10 秒，随后 baseline 采样 50 秒，再以完全相同地图采集 snow 档位。项目指南要求每台设备每个条件至少 3 次，并保留每次原始报告。P95 和掉帧比例必须来自页面逐帧数据，不能从截图或肉眼 FPS 读数推算。

云测录屏、远程桌面镜像和高频日志会干扰帧率。正式性能样本必须关闭 screencast，或把带镜像的结果标为诊断样本，不纳入正式 FPS 结论。Android Chrome 的官方远程调试文档也明确提醒，screencast 会降低帧率。[4]

对于内存，iOS Safari 不应把页面 JS heap 当成 GPU 或系统总内存。若平台只能提供曲线，就保留曲线附件并将无法可靠获得的字段设为 `null`，不要估算。Android Chrome 的浏览器进程内存也不能直接等价于游戏页面内存。

## 推荐执行顺序

1. 先用现有 Playwright 脚本继续做快速功能回归：进入游戏、拖拽地图、选择工具、建造道路/住宅/商业/工业、推进模拟、刷新恢复。
2. 建立 BrowserStack Automate 账号和访问凭据。凭据只能放在云测平台或 GitHub Secret，不要发送到聊天窗口，也不要写入仓库。
3. 新增移动 Web Appium/Playwright 云测配置，先运行一台 iPhone Safari 和一台 Android Chrome 的功能烟测。
4. 把页面帧时间采样结果转换为项目现有 JSON 格式，运行 `analyze_real_device_performance.py`，检查阈值和元数据。
5. 每台设备完成 baseline、snow-low、snow-medium 的 3 次有效采样；如果出现 WASM context lost、白屏、崩溃、持续内存增长或明显热降频，直接判定稳定性阻断。
6. 只有原始 JSON、设备信息、Trace/Timeline、截图和采样构建 SHA 齐全后，才可把 `real-device-pending` 改为通过候选；在此之前不要修改门禁状态。

## 最终判断

云测能解决“没有 iPhone/Android 实机可连接”的设备获取问题，也能比当前 Chromium 仿真更可靠地验证真实浏览器上的游戏入口、触控和 WASM 行为。它不会自动解决游戏本身的 WASM 初始化、地图显示或玩法设计问题，也不会因为购买云测服务就自动产生合格的性能报告。当前最实际的下一步是接入 BrowserStack Automate 的真实 Safari/Chrome 浏览器，先完成功能烟测，再接通现有性能 JSON 分析器。

## References

[1]: https://www.browserstack.com/automate "BrowserStack Automate browser test automation infrastructure"

[2]: https://appium.io/docs/en/latest/ecosystem/drivers/ "Appium official drivers"

[3]: https://appium.io/docs/en/2.0/guides/caps/ "Appium capabilities"

[4]: https://developer.chrome.com/docs/devtools/remote-debugging "Chrome DevTools remote debugging"
