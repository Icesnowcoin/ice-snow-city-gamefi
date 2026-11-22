# Ice Snow City — 冰雪城市轻量策略游戏

[![CI/CD Pipeline](https://github.com/Icesnowcoin/ice-snow-city-gamefi/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/Icesnowcoin/ice-snow-city-gamefi/actions/workflows/ci-cd.yml)

当前主流程为手机横屏网页中的 **MicropolisCore WASM 网格城市模拟**，不是图片热点场景或仪表盘。真实引擎加载、版本、hash 或初始化失败会明确阻断，不静默回退。NFT 不恢复；保留游戏内 ISC 余额、领取、注入城市资金，以及项目既有可选钱包签名代码。游戏余额不等于链上代币转账。

## 当前可玩流程

- 从开场“进入游戏”进入真实城市地图；沿用引擎的 Haight 城市作为起步地图。
- 点按建设道路、住宅区、商业区、工业区和公共设施；原生工具改动真实地图并扣除城市资金。
- 电厂与电线采用原生工具。电网空地基础建设费用为 $5；跨道路或清理地形的费用以引擎实际结果为准。电力状态读取原生通电位，RCI 需求读取原生需求阀值。
- 单指拖拽街区、按钮缩放和恢复街区视角；拖拽、失去触控捕获、第二根手指不会当作点按建造。
- 昼夜过渡、窗灯、道路光带与拥堵红闪保留。暂停同时停止城市模拟与城市日历；每个游戏日仍为 4320 单位、432000ms（7.2 分钟）。
- 城市资金的正向经营净变化按现有规则结算为待领取 ISC；领取后可注入城市财政。首次加载的资金不是收入，ISC 注资不是收入，不能重复领取。
- 城市地图通过 IndexedDB 与 localStorage 安全副本保存；刷新恢复地图、资金和游戏余额。存档只在当前浏览器，不是跨设备云存档。

**供水限制：**经典 Micropolis 引擎没有市政水网。当前水源/水管是辅助覆盖计算；不会因缺水阻止原生区域生长或停产。界面明确注明，不把辅助指标冒充原生经营机制。

旧六区图片热点、资源仪表盘、NPC、农场、资产商城和 3D 总览的历史源码不代表当前已完成玩法，不作为主游戏入口。

## 运行与验证

```bash
pnpm install --frozen-lockfile
pnpm dev                         # http://localhost:3000/game
pnpm test:micropolis-regression   # 核心单测、真实 WASM、类型与生产构建
pnpm test:micropolis-playable     # 生产浏览器触控：领取/注入/原生电线/暂停/缩放/拖拽/刷新
pnpm test:micropolis-performance  # 生产浏览器三场景性能与触控验收
```

浏览器脚本使用 Playwright 与 `/usr/bin/chromium`，可用 `CHROMIUM_PATH` 指定 Chromium。测试不会在游戏中添加假收入或测试专用引擎 API。领取浏览器测试使用已获得的待领取 ISC 存档夹具；真实电线与区域通电由真实 WASM 集成测试单独验证；领取测试不证明持续税收盈利。

**模拟通过不等于真机通过。**CPU 限速不是 iPhone/Android，短测不是长期温升测试。当前更新的正式生产发布与手机真机验收需独立确认，不将 checkpoint 或 GitHub 备份当作已上线证明。

技术栈：React 19、TypeScript、Canvas2D、MicropolisCore C++/WASM、Express/tRPC。Micropolis 引擎相关源码和资源遵循其原有开源许可证。
