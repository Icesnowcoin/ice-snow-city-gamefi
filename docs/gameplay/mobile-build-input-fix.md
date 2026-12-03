# 手机地图输入与操作反馈修复（2026-12-03）

用户反馈正式站只能缩放、不能进行游戏操作。截图里工具栏已选公园、真实城市统计已显示，底部却仍停留在“正在加载真实城市模拟核心…”。本轮没有重新制作美术或添加经济/玩法系统，直接检查输入与动态反馈。

## 复现与结论

只读查询正式站 https://icesnowbg-qmt32hr7.manus.space/__manus__/version.json 返回 version 9cde3a0e、timestamp 1796221210424。Sandbox 浏览器正式站正常会话可以就绪，未发现常驻全屏拦截层。中文页面却声明 html lang=en，用户截图有网页翻译标识。

旧生产包在普通 Chromium 844/667 与 WebKit 844 的原生触摸下可以建造公园和住宅。因此没有证据声称“所有手机都无法施工”，也没有用户手机异常栈可证明其唯一根因。WebKit 667 初次基线卡在 Playwright 的元素稳定性等待，不是引擎错误。

两个可独立复现的实际缺陷：

1. 在旧包的画布 setPointerCapture 注入原生捕获异常后，pointerdown 在初始化手势前抛错，随后地图点按无效；两次公园/住宅点按产生两个页面异常，公园原生图块仍为0、资金仍为20000。缩放是另一条按钮路径，不受这个异常影响。该测试证明失败路径，不等于已从用户设备采到相同异常。
2. 模拟网页翻译将反馈的直接文本节点替换成 font 节点后，React 仍更新脱离文档的旧 Text；真实公园图块变为42、资金20000→19990，屏幕反馈却保留“正在加载真实城市模拟核心…”。此为可见反馈失效，不能据此推断引擎未加载。

## 最小修复

先建立手势，再把指针捕获作为可选增强，以能力检查和窄范围 try/catch 保护。cancel/lostcapture 按 pointerId 清理，不再让其他旧指针取消当前触摸。第二指仍取消单指施工；被取消手势不会在抬手时建造。触摸12 CSS px容差、鼠标8 px，抬手也检查最终位移，防止丢失move事件后误施工。没有添加 click 兜底，避免触摸兼容 click 二次扣款。

html 改为 zh-CN、translate=no/notranslate，google meta notranslate；真实城市 section 同样保护。反馈改为独立单文本子元素，针对已经发生的翻译DOM替换，后续React更新可以重新显示当前反馈，不再修改看不见的旧节点。

工具选中立即说明如何操作。建设模式显示与真实正交投影对齐的网格，真实施工后显示地块标记、原生返回结果和实际资金差额，不能按标价伪造扣款。网格、标记和提示全部 pointer-events:none；住宅等区划仍先选地块预览，再明确确认才执行原生工具，取消不扣款。首关流程、原城市存档、ISC/钱包和游戏日倍率均未改变，未恢复NFT。

## 已完成证据

完整统一回归：27文件410测试全部通过，真实WASM smoke、TypeScript、production build、git diff --check通过。新增覆盖捕获异常/缺失、按ID取消、小幅手抖、没有move的位移抬手、可见反馈和翻译节点替换，并把旧“拖拽不建造”的弱测试从query切换成真正道路工具并断言视角移动。

完整生产Express服务本机3011，真实MicropolisCore地图与原生工具，DPR2、hasTouch移动模拟。两内核Chromium/WebKit × 两尺寸844×390/667×375共4组普通输入通过；两个内核844×390同时注入捕获抛错+翻译节点替换共2组通过；WebKit667×375捕获API缺失1组通过，总计7组。不是iPhone或Android真机。

每组实际验证：公园原生0→42并扣10；道路原生0→67并扣10；电网原生0→210并扣5；推土机把刚建道路恢复为0；住宅预览取消地图/资金不变，确认生成中心244并扣100；pagehide安全副本和真实刷新后公园、住宅与资金恢复；页面异常为空，提示能显示真实施工。正常尺寸与故障组均不使用DOM click或force跳过命中测试：控件先检查可见矩形和elementFromPoint，再发真实touchscreen输入。WebKit自动稳定性等待在无障碍可点击页面偶发卡住，测试使用上述原生触摸，不将自动化等待问题误记为游戏按钮不可用。

报告：reports/mobile-input/after/input-diagnosis.json、after-capture-translation/input-diagnosis.json、after-capture-missing/input-diagnosis.json；旧包注入对照：before-capture/input-diagnosis.json、before-translation/input-diagnosis.json。真实WebKit住宅预览截图：reports/mobile-input/after/webkit-844-zone-preview.png。

首关完整两路线重新通过：最终870/840，真实修电/铺路、暂停/模拟隐藏计时、单次领取/连点防重、配额失败回滚、住宅扩建、继续同城和坏档保护均通过。CPU4 10秒p95 50.0/33.4ms，主线程37.4%/34.8%，无pageerror。报告reports/mobile-input/first-store/browser-acceptance.json。

## 交付边界

尚未从用户iPhone读取事件栈，不声称已证明或解决该设备的全部问题。浏览器原生触摸模拟不等于真机验收。正式域名是否包含本轮修复，须以新checkpoint后实际部署为准，不把新预览保存当作生产发布验证。本轮不声称已把全部场景美术完成。

GitHub安全备份分支：release/mobile-build-input-fix-20261203。禁止提交env/token/node_modules/workflows，不修改main。
