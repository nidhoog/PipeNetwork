# 交接记录

整理日期：2026-11-06。独立项目根目录：`E:/Source/PipeNetworkDemos`。

## 用户目标与本次交付

将找到的 `pipe-flow` 与 `particle-flow` 整理成可独立打开、构建、运行并交给新对话继续的项目。本次不改演示功能、不移植到引擎、不做物理求解。

- 原样保留两个子项目的 `main.cpp` 与 `CMakeLists.txt`，来源与 SHA256 见 `SOURCE_MANIFEST.md`。
- 新增根 CMake 入口：统一 C++17、MSVC UTF-8、输出到 build/bin、选择外置 VTK 9.4.x。
- Windows 配置时为每个目标/配置生成 `Run-<目标>-<配置>.cmd`。运行时只临时增加所选 VTK DLL 目录，不更改系统环境，不依赖原 aoboskills 目录。
- 新增中文 README、接手约定、来源清单与忽略项。不复制旧 build、SDK 或原 EXE，不初始化 Git、不提交、不推送、不下载、不删除。

## 本机依赖位置

| 项目 | 路径或选择 |
| --- | --- |
| 原示例 | `E:/Source/aobos/aoboskills/.claude/skills/aobo/examples/{pipe-flow,particle-flow}` |
| 新项目 | `E:/Source/PipeNetworkDemos` |
| CMake | `D:/Program Files/CMake/bin/cmake.exe` |
| 生成器 / 平台 / 配置 | `Visual Studio 17 2022` / `x64` / `Release` |
| VTK CMake 配置 | `E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4` |
| VTK 运行库 | `E:/Source/youqiao/VTK/INSTALL/bin` |
| SDK 版本 | VTK 9.4.2，由本机 SDK 头文件核对 |

这些是本机路径，不属于通用 CMake 的硬编码依赖。目录迁移后须重新配置，SDK 保持外置。

## 验收记录

以下为交给主代理执行/补记的清单，不代表已经完成：

- [x] 四份提取文件与原文件逐一 SHA256 相同，且与 `SOURCE_MANIFEST.md` 基线一致。
- [x] 核对原四文件在整理前后没有改动。
- [x] 独立审查新增根 CMake 与生成的 CMD 启动内容。
- [x] 使用新的 build 目录完成根 CMake 配置，并构建两个 Release 目标；记录实际命令与退出码。
- [x] 检查生成的两个 Release 启动入口定位新项目 EXE 与所选 VTK DLL，不引用原项目代码目录。
- [ ] 若用户需要 GUI 验收：分别打开窗口，确认动画；`pipe-flow` 测试 A/D 截面移动，`particle-flow` 检查六路径粒子。仅在实际观察后勾选。

包装执行者没有启动 GUI，也未运行主工程配置/编译，不将静态检查当作构建或界面通过。README 提供的命令供主代理验收使用；最终结果应在此追加，保留未覆盖范围。

### 主代理实际复核（2026-11-06）

原始四文件在复制前后与整理目录的 SHA256 均一致。独立规格审查及新增 CMake/CMD 包装质量审查均通过，源码内容没有修改。

执行的命令如下，两条退出码均为 **0**：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos' -B 'E:/Source/PipeNetworkDemos/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/build' --config Release --target pipe-flow particle-flow --parallel 2
```

环境：MSVC 19.44.35228.0、Windows SDK 10.0.26100.0、外置 VTK 9.4.2。配置仅出现原子项目的 `VTK_USE_FILE` 弃用警告，不影响构建。

产物：`build/bin/Release/pipe-flow.exe`（53760 字节）与 `particle-flow.exe`（47104 字节）。两个 `Run-*-Release.cmd` 引用上述新产物，DLL 目录从所选 VTK 导入目标生成，无旧示例目录依赖。对两个新 EXE 及其可达 VTK DLL 递归执行 `dumpbin /dependents`，共检查 46 个文件；以外置 VTK bin 和 Windows System32 为搜索范围，未发现静态导入 DLL 缺失（Windows API-set 名称由系统解析）。

**未验证范围：** 本轮没有启动这两个新 EXE，没有做窗口像素、动画、A/D 或退出生命周期验证。静态依赖检查不能保证所有动态加载模块可用。本项目仍依赖本机外置 SDK，并非便携发布包；未初始化 Git、未提交、未推送。新对话可直接从 README 的启动入口开始目视体验，不必重新搜索或提取项目。

## 功能边界与源码已有问题（本次不修）

1. 两个 Demo 的路径和速度由代码合成，无需外部模型文件，不是 CFD、管路网络求解、电流求解或实测数据。
2. `pipe-flow`：三维管道、流线、箭头、350 粒子，右侧截面为 200×200 采样。A/D 移动截面，步长 0.3；控制台的 “drag slider” 提示与实际实现不符，实际没有滑块。
3. `pipe-flow`：固定积分步长为 0.016，而定时器设为 33 ms，动画时间尺度不等同于真实时间。
4. `pipe-flow`：回流流管最大速度 2.5 与截面使用的 2.8 不一致；短连接管只显示表面，没有各自独立的粒子。
5. `particle-flow`：六路径（两条水路、回流、两条电流路径、立管）共 2300 粒子，无自定义快捷键，没有截面、速度色标或可见流管。控制台的 Render 耗时不是 GPU 精确计时。
6. 原子项目保留旧式 `include(${VTK_USE_FILE})`；可能产生弃用警告。本次不为消除警告改动原文件。
7. 启动入口不负责完整运行库部署；VTK 及相关运行依赖仍须存在。未确认原项目可公开再分发，不应自行补写 MIT 或其他许可证。

## 后续建议

新的接手对话先读取本文件与 README。若下一步要修复旧提示、时间步长或速度口径，应将其作为新的明确变更，记录四份原文件的后续修改，并补充相应验证；不要把这些功能修复混入本次原样提取。

## Three.js 新需求调研（2026-11-06）

用户提供 `https://github.com/nidhoog/PipeNetwork`，提出新增浏览器三维展示：管壁应力/应变模式、管内流量/流速/压力模式及标签图表。当前仅完成只读调研与设计草案，方案尚待确认，未开始实现。

实际执行的本地检查包括以下 PowerShell 命令，均成功读取或计算；本地无 `.git`，因此没有执行 Git 状态或历史命令：

```powershell
Get-Content -LiteralPath 'README.md'
Get-Content -LiteralPath 'docs/HANDOFF.md'
Get-Content -LiteralPath 'docs/SOURCE_MANIFEST.md'
Get-Content -LiteralPath 'AGENTS.md'
Get-Content -LiteralPath 'CMakeLists.txt'
Get-Content -LiteralPath 'docs/organization-plan.md' -TotalCount 90
rg --files -g AGENTS.md -g CMakeLists.txt -g package.json -g '*lock*' -g '!build*/**'
@('examples/pipe-flow/main.cpp','examples/pipe-flow/CMakeLists.txt','examples/particle-flow/main.cpp','examples/particle-flow/CMakeLists.txt') | ForEach-Object { Get-FileHash -LiteralPath $_ -Algorithm SHA256 }
```

四项本地 SHA256 均与来源清单一致。本轮没有重新读取原来源目录进行双边哈希比对。GitHub 连接器成功读取远程仓库元数据（默认分支 `main`）；读取根目录返回 HTTP 404，消息明确为 `This repository is empty.`，当前远程尚无可读取的项目文件。另核对 Three.js 官方管体几何、材质裁剪与 HTML 标签文档。

设计草案位于 `docs/superpowers/specs/2026-11-06-pipe-network-threejs-design.md`。建议新建独立 `web/` 子项目，先做明确标注的演示数据与两种模式，再接真实结果；不从现有合成动画推定应力或压力。

独立只读审阅核对了原 Demo 的几何与数据边界，并审阅设计草案。按反馈补充了显式分支节点、演示流量收支与节点压力一致性，明确缺失依赖时不得自动下载/安装；初始拓扑收敛为主管、三通、两支路和立管。随后再次对四份来源文件与清单基线逐一断言比较，全部为 `MATCH`，检查命令退出码为 0。这是设计审阅与完整性核对，不是 Web 实现或源码审查通过记录。

本轮没有修改 C++ 或构建脚本，没有安装/下载依赖，没有修改来源文件、SDK 或系统 PATH，没有初始化 Git、提交或推送。未重新配置/构建 VTK，也未启动 VTK 窗口；未创建、构建或目视验收 Three.js 界面。上方历史构建结果不代表新增 Web 功能已通过。

## Three.js 效果 Demo 实现与实际验收（2026-11-06）

用户随后明确：“我只是做一个效果demo，只管效果，不是一个正式的项目。”据此直接制作轻量本地演示，不增加正式工程、后台、物理求解或真实数据接口。

### 交付

- `web/index.html`、`styles.css`、`ui.js`：中文界面、管段列表、模式/字段开关、三维标签、数值、两条 SVG 趋势曲线、时间与相机控制；窄窗口有选管段和数据详情抽屉。
- `web/network.js`、`main.js`：七条程序生成管路、圆角弯头、法兰/螺栓、泵、阀门、仪表、支架和底座；外部应力/应变云图与演示变形，内部透明/剖切管壁、动态粒子及压力配色。
- `web/server.mjs`、`Start-Demo.cmd`、`README.md`：只绑定本机 `127.0.0.1:4173` 的静态服务，无安装或构建步骤。
- `web/vendor/`：复用本机已有缓存的 Three.js 0.185.1，只复制三个必要 JS、依赖许可证及版本标记。具体来源见 Web README；没有下载或安装。该依赖自带 MIT 文本未作为原 VTK 源码或整个项目的许可证。
- 实际浏览器截图：`docs/screenshots/threejs-exterior.jpg` 与 `threejs-interior.jpg`。

### 实际命令及结果

在 `E:/Source/PipeNetworkDemos/web` 执行：

```powershell
npm run check
node server.mjs
(Invoke-WebRequest -Uri 'http://127.0.0.1:4173/' -Method Head).StatusCode
```

`npm run check` 实际执行四项 `node --check`（main/network/ui/server），最终退出码 0。服务成功输出本机 URL；页面和 Three.js 模块 HTTP 检查返回 200。独立检查编码的上级路径、点文件和 POST，请求分别返回 403、403、405。

从项目根目录执行的场景运行检查如下，退出码 0，得到七管段、18 个可拾取网格，四种模式/字段组合的数值均有限：

```powershell
node --input-type=module -e "import {createNetwork} from './web/network.js'; const n=createNetwork(); console.log('pipes',n.pipes.length,'pickables',n.pickables.length,'objects',n.group.children.length); for(const [mode,field] of [['exterior','stress'],['exterior','strain'],['interior','velocity'],['interior','pressure']]){n.update(18.5,{mode,field,selected:'P-03',cutaway:true,deformation:6});const m=n.getMetrics('P-03',18.5);if(!Object.values(m).filter(v=>typeof v==='number').every(Number.isFinite))throw Error('nonfinite metrics');console.log(mode,field,'ok',m.velocity.toFixed(2));} console.log('bounds',n.getBounds().getSize(n.getAnchor('P-01')).toArray());"
```

最后重新用 `Get-FileHash -Algorithm SHA256` 对四份保留文件逐一与来源清单基线断言比较，全部 `MATCH`，退出码 0。没有重读原来源目录做双边比较，也没有重新运行 VTK 配置/编译；新功能与该构建无关。

### 实际浏览器观察

已在本机 Edge 的完整桌面窗口和应用内窄窗口实际打开、观察并操作，不以语法检查替代界面验收。

- 已观察外部应力/应变云图切换、演示变形 0/20、恢复内部模式时清除变形。
- 已观察内部流动粒子、速度/压力切换、完整透明管壁/剖切切换；压力模式增加蓝紫管壁层次，与流速模式区别。
- 已实际点击列表 P-03 及三维画面中的 P-05，选中名称/指标/标签/曲线联动；标签关闭后可见标签数为 0，再开启恢复。
- 已实际暂停、恢复播放、把时间滑杆移至 60 秒、切换 2×/1×、开启/关闭自动环绕，并观察俯视及全景恢复。
- 窄窗口已选择 P-04 并打开/关闭详情抽屉，确认数值与两条趋势曲线可见。
- 最后一次浏览器错误日志读取为空；首轮出现图形驱动着色器精度警告，未观察到渲染失败。最初 PCFSoftShadowMap 弃用提示已通过使用当前 PCFShadowMap 消除。

代码审查代理与 JavaScript 专项代理分别检查新脚本、场景及 UI 契约，最终没有遗留需修复问题。审阅中修复了内部模式残留变形和时间滑块保留焦点不跟随的问题；目视调整了地面边界、全景距离及列表滚动区域。

一次样式追加命令误把 `web/styles.css` 作为 `web` 工作目录中的相对路径，产生找不到 `web/web/styles.css` 的错误，未写入该路径；随后改为 `styles.css` 成功追加并重新检查。

### 未覆盖与边界

未逐项验收正视、聚焦按钮或所有鼠标/键盘组合；未做跨设备兼容、帧率基准、长时间稳定性或工程数值准确性测试。启动 CMD 已静态审阅，实际预览由 `node server.mjs` 启动，没有以双击 CMD 作为本轮启动证据。所有场、标签、趋势和变形均为效果演示数据。原 VTK GUI 验收仍未进行。

没有修改原四文件、CMake、SDK、系统 PATH 或来源目录，没有初始化 Git、提交、推送或发布站点。本次结果保存在本机 `web/`，远程仓库未写入。

预览结束后已向本轮所属服务会话发送 Ctrl+C，服务进程退出；保留已加载的 Edge 演示页供继续体验。刷新或重新打开前，请使用 `web/Start-Demo.cmd` 重新启动服务。末次用 PowerShell `Add-Content` 追加这条清理记录时遇到文件访问拒绝，随后通过工作区补丁工具成功补记，未请求扩大权限。

## 单管三维稳态展示修订（2026-11-06）

用户进一步明确：整体管网仅做模型展示，单独查看每根管的管内/管外稳态结果，并强调结果应在三维管体内展示。用户确认同时展示压强 p（kPa）与截面压力合力 F（kN）。本节是当前行为，上方整网云图与时间趋势记录为历史版本。

### 实际变更

- 默认全景为中性金属模型，无整体结果云图、粒子或计算值；选择管段后进入单管外部/内部，仅保留该管形与端部法兰。
- 新增 `web/steady.js`，场值、图例、标签与空间曲线共用固定合成稳态工况；p 沿程变化，F=pA，Q=A×平均速度。F 指当前截面表压作用合力，不指整根弯管的净受力。
- 内部用三维连续着色体展示压强/截面压力，带入口、取样点和出口的 p/F 标签。沿程取样控制三维截面环与圆盘；F 模式有五个沿截面轴向的三维箭头，箭头长度仅作大小示意。
- 外壁应力/应变与放大变形均为静态；速度模式粒子可以移动，但不改变任何数值、颜色、变形或分布曲线。
- 删除时间滑杆、计时读数与时间波动趋势，改为沿程压强及径向流速分布。区分取样中心流速与截面平均流速。
- 修正单管包围盒被隐藏粒子原点污染、流速体侧面/端面径向取样不一致、箭头被透明云图覆盖及立管顶部标签出界问题。

### 执行与核验

在 `web/` 执行 `npm run check`，新增 steady.js 后实际检查 main/network/steady/ui/server 五份 JS，最终退出码 0。

本轮尝试 `node server.mjs` 返回退出码 1，提示 4173 已占用。随后使用既有本地服务，执行 `(Invoke-WebRequest -Uri 'http://127.0.0.1:4173/' -Method Head).StatusCode` 返回 200，实际刷新页面加载了新版本。本轮未核定既有服务归属，没有终止该监听进程。

实施前先执行旧版指标时间不变性断言：P-01 的 t=0 与 t=25 指标不同，断言按预期失败。改动后主代理通过 `node --input-type=module` 运行断言：7 管×5 字段在 t=0/1000 的指标与可见几何相同；入口/出口 p、F=pA、Q=Av、单管拾取隔离与总览七管恢复均通过。执行者还核对了全场颜色、截面朝向和辅助物体对 bounds/pickables 的隔离。

最终额外执行的三维箭头断言如下，退出码 0：

```javascript
import assert from 'node:assert/strict';
import {createNetwork} from './network.js';
const n=createNetwork();
n.update(500,{scope:'pipe',selected:'P-01',mode:'interior',field:'force',sample:1,cutaway:true});
const glyph=n.group.getObjectByName('P-01 section force arrows');
assert.equal(glyph.children.length,5);
for(const arrow of glyph.children) for(const part of [arrow.line,arrow.cone]) {
  assert.equal(part.material.transparent,true);
  assert.equal(part.material.depthTest,false);
  assert.equal(part.renderOrder,6);
}
assert.deepEqual(n.getMetrics('P-01',0),n.getMetrics('P-01',1000));
assert.ok(n.getBounds('P-06').min.y>2);
```

主代理实际在 Edge 观察了中性总览、P-01 的三维压强连续云图、截面压力颜色与轴向箭头、取样位置 50%→100%、速度示踪，以及 P-06 单管应力/应变与静态变形 20×。只有选中管显示；入口/出口及取样三维标签可见。对粒子运行前后的可见 p/F/Q/平均速度及两条 SVG 分布曲线做 DOM 逐值比较，结果完全相同。

短窗口实际检查 1366×768 与 1366×720，内部模式管段列表可用高度分别为 191px 与 143px，列表可滚动；检查后恢复默认窗口尺寸。最终浏览器错误日志为空。

独立代码审查与 JavaScript 专项静态/Node 契约检查完成，无遗留需修复问题；不是 Git/PR 审查。箭头首次虽有对象和数值、但被后绘制的透明云图覆盖，目视发现后将箭头放入透明渲染队列并设 renderOrder=6，实际截图确认可见；不以对象存在代替目视通过。

最后四份 VTK 保留文件再次与来源清单 SHA256 基线断言比较，全部 MATCH；未重新读取来源目录做双边比较，也未重新构建或启动 VTK。无依赖下载、SDK/PATH/CMake 修改、Git 初始化、提交、推送或站点发布。

实际截图保存在 `docs/screenshots/threejs-steady-overview.jpg`、`threejs-steady-pressure.jpg`、`threejs-steady-force.jpg`、`threejs-steady-exterior.jpg`。已保留 Edge 的单管三维压力箭头页。

未验收范围：未逐个目视所有七根管、所有取样位置及视角；新版本未重新跑完整窄屏抽屉流程或性能/长时测试。所有数值仍为演示稳态场，没有接入或执行真实管路/结构求解。

## 三视图指标收敛（2026-11-06，当前展示规则）

用户最新要求：“三维模型带上流速，单段管外只展示应力，管内只展示压强就行。”本节取代上方版本中的整网纯模型、单管应变与截面压力展示规则。

- 整体管网：保留泵、阀门、法兰、底座等模型，透明管壁内展示七条管路的彩色流速粒子/流线；三维标签与侧栏使用固定平均流速（m/s），图例范围 0–6 m/s。播放/暂停及示踪速度控制仅在此视图显示。
- 单管外部：只展示选中管的应力云图、应力标签/极值与沿程应力曲线，单位 MPa。
- 单管内部：只展示选中管的压强云图、取样截面、入口/出口压强与压降及沿程压强曲线，单位 kPa。
- 移除应变、截面压力、力箭头、变形与单管流速入口；场景层也按视图固定 velocity/stress/pressure，忽略矛盾字段输入。所有数值保持稳态，只有整体示踪粒子运动。

### 实际执行和结果

读取 README、既有交接和来源清单后，修改 `web/network.js`、`ui.js`、`main.js`、`index.html`、`styles.css` 与 README。没有改动 C++、CMake、SDK 或系统 PATH，也没有下载、安装、Git 操作或远程发布。

首次浏览器重载发现整体视图在第一帧报 `Cannot read properties of undefined (reading 'x')`，在 `network.js` 粒子路径索引处停止。实际执行以下命令重现，退出码 1：

```powershell
node --input-type=module -e "import {createNetwork} from './network.js'; const n=createNetwork(); n.update(-0.01,{scope:'overview',selected:'P-01'}); console.log('negative clock safe');"
```

原因是首次动画帧时刻可能早于初始化末次 performance.now，原逻辑只限制时间步长上界，使粒子相位为负。修复为时间步长限制在 0–0.05 秒，并对粒子相位使用正模。另移除了旧 CSS 中隐藏整体示踪控制的规则。

最终通过 `node --input-type=module` 实际检查 -1000、-0.01、0、0.01、1000 各动画时刻，所有实例矩阵有限；单管模式强制传入 force 与 deformation:20 也不显示力箭头或变形；指标在 t=0/1000 完全一致。命令退出码 0。独立审查进一步核对七管段、矛盾字段输入、返回总览后的七组粒子恢复与颜色缓存，均通过。JavaScript 专项审查和独立代码审查无遗留需修复问题。

`npm run check` 实际运行五份 JS 语法检查，最终退出码 0。对现有服务执行 `(Invoke-WebRequest -Uri 'http://127.0.0.1:4173/' -Method Head).StatusCode` 返回 200；本轮仅复用该服务，没有新建或终止监听进程。

已在应用内浏览器实际观察修复后整体模型与示踪控制；在 Edge 桌面窗口实际观察三种视图及整体→应力→压强→整体切换。外部页面可见文本不含应变、截面压力、流速或 kPa；内部页面可见文本不含应变、等效应力、截面压力、流速、kN 或 MPa，两个检查均返回 false。最终 Edge 重载的错误日志为空。

四份 VTK 保留文件重新与来源清单基线作 SHA256 断言，全部 MATCH。未重新读取原来源目录或构建/启动 VTK。未验收所有管段、所有视角及长时性能；数据仍为各管独立合成稳态示意，不是整网求解结果。

当前截图为 `docs/screenshots/threejs-final-overview.jpg`、`threejs-final-stress.jpg` 和 `threejs-final-pressure.jpg`。浏览器保留在整体模型的流速视图。

## CSV 单窗口 VTK 云图（2026-11-06）

用户要求生成虚假管形、管内压强和管外应力 CSV，用 VTK 显示；补充要求一个窗口可切换，并带压力/应力色值指示。新增独立 `csv-demo/`；未修改根 CMake 或四份保留 C++ 文件。

### 交付与数据

五份 UTF-8 CSV：metadata、centerline、inner_points、outer_points、triangles。121 个截面、每环48点，每壁5808点及11520个三角形。中心线总长11.341592654 m，内外半径0.22 / 0.26 m。内壁 `pressure_kPa` 为160–460 kPa，外壁 `stress_MPa` 为42.014585787–208.512427314 MPa。

这些是单工况合成稳态表面标量，不是真实求解；应力类型尚未约定，不宣称是 von Mises。内壁表面不是流体体网格。查看器直接加载 CSV 坐标、三角形和结果；一个 renderer/window，页签或1/2切换，保持相机。管内显示去掉前侧约1/3的剖开管；色标、刻度、范围、MPa/kPa和页签高亮同步。灰色端口/切口只是壁厚示意，无结果值。

`csv-demo/Start-CSV-VTK.cmd` 为双击入口，README及SCHEMA说明使用和字段。生成器只用标准库，默认拒绝覆盖已有CSV；明确 `--force` 才替换五份样例。查看器针对等径、规则环采样单管，不能声称兼容任意有限元网格。

### 实际命令与检查

本机 `D:/Python3_13_1/python.exe` 已安装 VTK Python9.4.2，未安装或下载依赖，未修改SDK和系统PATH。

实际执行 `python csv-demo/generate_data.py`、`python csv-demo/viewer.py --validate-only` 均退出0。独立数据核验检查有限值、字段、点ID、半径、绕序、接缝、边界及48条母线的压力递减；半径误差不超过1.13e-9 m。另目录再生五文件SHA相同；无 `--force` 拒绝覆盖且原hash不变，`--force` 仅替换五文件并保留无关文件。

首次执行 `python csv-demo/viewer.py --screenshot csv-demo/screenshots/stress.png` 创建 Win32 VTK 窗口，写出截图且进程响应。桌面工具未列出该窗口；随后选择资源管理器准备启动入口时收到 `Computer Use app approval timed out`。没有完成桌面人工交互验收，不能把窗口创建或截图记作 GUI 验收通过。

主代理查看初始PNG发现色标默认自适应字体过大，改成固定16/13字号并关闭粗斜体。Python独立审查发现 PNG 写入失败仍打印 Saved；主代理以 `csv-demo/data` 现有目录为目标，复现 VTK errorCode=20002，修复为检查错误码并抛 OSError，仅成功才打印。已复审。

最终以 PowerShell here-string 传入 `python -B -` 的内联程序执行 Python AST、CSV加载、同一VTK窗口离屏渲染和事件回调检查，退出0。关键执行顺序和断言：

```python
app = PipeViewer(load_dataset(Path('csv-demo/data')), Path('csv-demo/data'), 'stress')
app.window.SetOffScreenRendering(1)
app.interactor.Initialize()
app.window.Render()
window_address = app.window.GetAddressAsString('')
camera = app.renderer.GetActiveCamera()
pose = (camera.GetPosition(), camera.GetFocalPoint(), camera.GetViewUp())
app.save_screenshot(Path('csv-demo/screenshots/stress.png'))
app.interactor.SetEventPosition(350, app.window.GetSize()[1]-100)
app.on_click()
assert app.mode == 'pressure'
assert app.inner.GetVisibility() and not app.outer.GetVisibility()
assert app.scalar_bar.GetLookupTable() is app.inner.GetMapper().GetLookupTable()
assert app.scalar_bar.GetLookupTable().GetRange() == (160.,460.)
assert app.scalar_bar.GetTitle() == 'Pressure\n(kPa)'
app.save_screenshot(Path('csv-demo/screenshots/pressure.png'))
app.interactor.SetKeySym('1')
app.on_key()
assert app.mode == 'stress'
assert app.outer.GetVisibility() and not app.inner.GetVisibility()
assert app.scalar_bar.GetLookupTable() is app.outer.GetMapper().GetLookupTable()
assert app.scalar_bar.GetTitle() == 'Stress\n(MPa)'
assert app.window.GetAddressAsString('') == window_address
assert pose == (camera.GetPosition(), camera.GetFocalPoint(), camera.GetViewUp())
app.window.SetSize(1100,720)
assert app.tab_y == (603,638)
app.interactor.SetEventPosition(350,620)
app.on_click()
assert app.mode == 'pressure'
```

另检查截图目标为现有目录时正确抛 OSError，stdout不含 Saved；该预期失败有 VTK Unable to open file 日志。主代理实际查看两份最终PNG，确认外壁应力热点、内壁剖开压强渐变及对应色标、单位、极值和高亮均可见。截图为 `csv-demo/screenshots/stress.png`、`pressure.png`。这是离屏渲染/回调检查，真实鼠标点击、拖动、滚轮、双击启动入口及原生窗口缩放手势尚未验收；未作性能、长时运行验收。

独立 code-reviewer 审查无阻塞问题；复核无非流形边、绕序冲突，内外法线方向正确，CSV值与生成式差值小于5e-10。Python审查修复上述截图错误后复审通过。ruff/mypy/pylint/black/bandit 未安装，未下载或声称通过。

原有两目标重新配置/构建：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos' -B 'E:/Source/PipeNetworkDemos/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/build' --config Release --target pipe-flow particle-flow --parallel 2
```

两命令退出0，Windows SDK10.0.26100.0；两个子 CMake 仍有 VTK_USE_FILE 弃用警告，未修改来源文件去消除警告。四份文件使用 Get-FileHash SHA256 与 SOURCE_MANIFEST 基线逐一断言，全部 MATCH；未重新读取或构建来源目录，未重启原两个Demo。没有新增C++目标、Git初始化/提交/推送或添加许可证。

交接文档首次通过 Python 追加时收到 PermissionError，检查文件并非只读后改用工作区补丁工具写入；失败操作没有改动既有内容。

使用 Python 标准库 ZipFile 将两个脚本、启动入口、README/SCHEMA、五份CSV及两份PNG共12个文件打包为 `csv-demo/pipe-csv-vtk-demo.zip`（1608432字节），实际 `testzip()` 为 None、条目数12；未包含SDK、构建缓存或EXE。

## 独立 C++ CSV 云图 Demo（2026-11-06）

用户明确要求同一套数据的 C++ Demo，随后要求界面只保留切换按钮、三维展示和颜色指示，窗口缩小。新增 `csv-demo/cpp/` 独立 C++17 / VTK9.4.x 工程，目标 `csv-pipe-viewer`；没有加入根 CMake，根工程仍只有原两个可执行目标。四份原 C++ 来源文件与现有五份 CSV 保持不变。

### 最终界面和入口

默认900×600，一个 renderer/window。画布仅两个简短按钮 `Outer stress` / `Inner pressure`、三维管道和色标；标题/副标题/数据文件名/极值说明/底部帮助已移除。色标仅显示单位 MPa / kPa 及六个实际数值刻度。外壁完整显示应力，内壁通过前侧约1/3剖开显示压强；切换保持相机。按钮宽度按实际文字计算，点击区增加6px，窄窗会换行。

点击或1/2切换，R恢复完整初始相机（重复按不会积累Zoom），S保存EXE旁screenshots，Q/Esc退出；默认VTK鼠标交互保留。`Start-Cpp-Demo.cmd` 调用构建目录按配置生成的入口，DLL目录来自VTK导入目标，只更改子进程PATH。构建依赖单独的csv-pipe-data目标，每次目标构建均同步五份CSV，不依赖重新链接。

源码为 Dataset.h / Dataset.cpp、main.cpp、CMakeLists.txt，另有启动入口及README。运行不需要Python，读取同一套内壁压强/外壁应力CSV；没有在C++里重新生成形状或结果，没有CFD/结构计算。适用范围仍为规则环采样、等径单管表面场。

### 实际构建和失败记录

使用已有SDK，没有下载、修改SDK、复制SDK/旧build、更改系统PATH或进行Git操作。

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos/csv-demo/cpp' -B 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build' --config Release --target csv-pipe-viewer --parallel 2
```

配置最终退出0：MSVC19.44.35228.0、Windows SDK10.0.26100.0、VTK9.4.2；Windows下pthread探测失败后正常找到Threads，不是配置失败。第一次在配置异步完成前提前发起构建，返回 missing CMakeCache.txt / 退出1；等待配置实际完成后重试，Release编译链接退出0。Dataset及main均通过 /W4 /utf-8 编译，未报告编译警告。

用户追加精简UI后重链曾返回 LNK1104，原因是同路径旧版EXE仍在运行；具体解锁与最终重链结果另记在本节末尾。

### 数据、渲染和事件验证

实际运行 `./csv-demo/cpp/Start-Cpp-Demo.cmd --validate-only`，退出0，默认EXE旁data可读，数量/长度/半径/160–460kPa与42.014585787–208.512427314MPa一致。直接EXE的 `--help` 成功；未知参数、参数缺值、非法view、render-only缺screenshot、validate-only混用截图、缺失数据目录六类错误均非0且报告原因。

读取器代理以g++13.2 / C++17及Wall/Wextra/Wpedantic/Wconversion独立编译，无警告，34项解析/输入检查通过：包括BOM、CRLF、引号/逗号/转义/字段内换行和乱序记录，以及整数溢出、维度乘法溢出、巨量声明、非有限数、尾随垃圾、缺列、重复ID、坏半径、错误单位/regime、退化三角等。测试入口只在stdin，临时数据由其清理，没有添加到源码包。

独立C++审查发现并修复两项：极端有限标量可能让LUT跨度溢出或恒定值扩展失效，现检查有限跨度/严格递增控制点，常量使用相对padding；不代表可显示的跨度明确拒绝渲染。另一项是不同cell_id可引用同组三点，现按内外region分别对排序后的三点集合去重，不改变原始绕序。主代理用修前EXE实际复现重复面被接受（退出0）；修后EXE确认内/外壁的同向和反向重复面全部拒绝。

主代理最终MSVC EXE检查通过：原数据；四类重复面；NaN、尾随数值文本、整数溢出、错误压强单位、三角点越界、重复point_id、缺应力列均拒绝；中文含空格目录+BOM+CRLF通过。恒定1e308实际渲染成功；±1e308有限值可校验但不可表示色标跨度时明确返回非0且不生成PNG；截图目标为现有目录时非0且不输出Saved。五份源CSV SHA保持原值，构建副本逐字节相同。

临时验证工程仅位于 `csv-demo/cpp/build/verification/`，不进入源码包，也没有给原项目增加测试钩子。实际命令：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build/verification' -B 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build/verification/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build/verification/build' --config Release --target csv-pipe-check --parallel 2
```

配置/编译均退出0。用子进程临时PATH加入已选择SDK的bin，运行 `csv-pipe-check.exe E:/Source/PipeNetworkDemos/csv-demo/data E:/Source/PipeNetworkDemos/csv-demo/cpp`，最终退出0。程序对真实VTK Interactor调用InvokeEvent，覆盖LeftButtonPress/Release、KeyPress+Char、MouseMove：同一window/renderer、默认900×600、仅3个2D演员（两按钮+色标）、外壁11520面/剖开内壁7680面、CSV字段、动态同一LUT指针/范围/单位、切换相机保持、鼠标旋转、三次R不积累缩放、640×480按钮点击、220px宽堆叠按钮、S新建截图、截图失败和Q Done断言全部通过。S测试使用唯一输出目录且先设置wireframe，确认S不会落入VTK默认surface操作，再恢复surface导出正常图片。

主代理实际查看最新 `csv-demo/cpp/screenshots/stress.png` 和 `pressure.png`（均900×600），确认只有两个按钮、模型和色标，模式高亮/单位/色阶对应。此为离屏渲染与VTK事件派发验证，没有把它写成桌面真实鼠标/键盘GUI验收；本轮未做桌面人工操作、长时性能或所有窗口尺寸验收。

### 审查与保留来源

独立code-reviewer对构建脚本/启动入口及需求集成审查通过；C++专项审查已复核重复面/LUT修复、精简后指针/observer/布局和临时断言，无剩余需改问题。最终cppcheck退出0，无error/warning级报告（有回调误报及style/unused提示）；工具需使用其现有cfg目录，未下载或修改工具，clang-tidy未找到。

本轮也实际执行原README的根CMake配置，以及 `cmake --build E:/Source/PipeNetworkDemos/build --config Release --target pipe-flow particle-flow --parallel 2`，均退出0；原两个VTK_USE_FILE弃用警告保留。四份来源文件重新对SHA256基线全部MATCH；根CMake SHA256仍为 `4ECA361C7102C21FBAB79801E0C11CA6A3436B6A508059164F5F04C3456827A3`。未修改/构建来源目录，未重启原两个Demo，未初始化Git、提交、推送、添加许可证。

### 最终构建目录与交付包

LNK1104排查：C++构建代理将PID48424的Path经Resolve-Path核对为旧 `csv-demo/cpp/build/bin/Release/csv-pipe-viewer.exe`，尝试Stop-Process返回“拒绝访问”/退出1；没有重试、升级权限或终止其他程序。保留该旧进程和构建目录，改用新的独立 `build-compact/`。启动入口及README路径已同步更新。

最终实际执行：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos/csv-demo/cpp' -B 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build-compact' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build-compact' --config Release --target csv-pipe-viewer --parallel 2
& './csv-demo/cpp/Start-Cpp-Demo.cmd' --validate-only
& './csv-demo/cpp/Start-Cpp-Demo.cmd' --view stress --screenshot 'E:/Source/PipeNetworkDemos/csv-demo/cpp/screenshots/stress.png' --render-only
& './csv-demo/cpp/Start-Cpp-Demo.cmd' --view pressure --screenshot 'E:/Source/PipeNetworkDemos/csv-demo/cpp/screenshots/pressure.png' --render-only
```

五命令最终均退出0，新EXE位于 `csv-demo/cpp/build-compact/bin/Release/csv-pipe-viewer.exe`。两PNG已由最终生产EXE重新导出，PNG头校验均900×600。最终生产版与临时事件测试采用相同源码；事件程序在精简UI后已重新构建、完整运行退出0，S唯一文件/保持wireframe与Q Done增强断言通过。

独立code-reviewer最后复审Start-Cpp-Demo两处build-compact路径、README配置/构建/EXE/入口以及实际生成的Release脚本，确认全部一致，无发现；没有将只读审查计为运行验收。

使用Python标准库ZipFile打包 `csv-demo/pipe-csv-vtk-cpp-demo.zip`，1013312字节、14个文件：六份C++工程/入口/说明文件、SCHEMA、五CSV、两PNG。testzip为None，每条目与现有源码逐字节一致；明确断言未包含build、EXE、DLL或Python文件。运行仅需C++产物及现有VTK/VC运行库。双击新版入口打开900×600程序；原有已开旧窗口不会被本次新链接更新。桌面人工交互验收仍未通过，仅上述离屏/事件验证已完成。

## 真实流固耦合浏览器版归入项目（2026-11-27）

将已修订的 liantiao 浏览器版放入 [browser-rom/](../browser-rom/README.md)。源码、12 份模型与网格资源、启动入口及三项校验脚本共 25 个文件，合计 238,467,069 字节，项目副本逐项 SHA-256 与交付目录相同。来源交付包为 browser-rom-aligned.zip，SHA-256 为 6E2586D7BF100A0E9F3B1FC401CBE967771E30039B51F3FE227C6DDEC61202CA。

从项目内运行 browser-rom/Start-ROM.cmd，打开 http://127.0.0.1:8766/。该入口只提供本机静态文件，流固耦合计算在浏览器执行，使用 liantiao 的固定网格和已训练 ROM。原来的 web/、csv-demo/ 和两个 VTK 目标各自独立，前两者继续使用原有合成数据。根 CMake 与四份 VTK 来源文件 SHA-256 均与基线一致。原始分卷、交付包和原示例目录已保留。

### 本次实测

在 browser-rom/ 从项目副本执行所有 .mjs 的 node --check，以及下列三项，退出码均为 0。后两项使用已解压的 liantiao 原始资料目录作为对照：

~~~powershell
node .\verify-controls.mjs
node .\verify.mjs 'C:\Users\24378\Documents\Codex\2026-11-27\referenced-chatgpt-conversation-this-is-an\work\archive-verified\liantiao'
node .\verify-mesh.mjs 'C:\Users\24378\Documents\Codex\2026-11-27\referenced-chatgpt-conversation-this-is-an\work\archive-verified\liantiao'
~~~

1.5 m/s、10 MPa 归档工况的流体压力逐条一致。结构位移最大绝对差 2.07×10⁻¹⁶ mm，应力最大绝对差 3.84×10⁻¹² MPa。3,700 个 INC 载荷面键和 167,865 个积分点编号及坐标通过核验，U1–U5 流体 ROM 对照通过。流体和结构网格分别提取 6,558 和 14,036 个表面三角形。

已从项目副本执行 Start-ROM.cmd，替换先前由本聊天启动的交付目录预览。首页 HTTP HEAD 返回 200，POD 基资源大小为 74,460,053 字节。实际浏览器载入模型并计算 1.5 m/s、10 MPa，页面显示最大位移 0.010745118 mm、最大 Von Mises 31.596802 MPa，观察到流体及结构云图，浏览器错误日志为空。

根项目按 README 的 VS 2022 x64 配置命令重新配置，再用 --config Release --target pipe-flow particle-flow --parallel 2 构建，两个命令退出码均为 0。保留历史 VTK_USE_FILE 弃用警告。本次未启动两个 VTK 窗口。

### 验证范围

浏览器对照证明归档 ROM 算法与数据接入一致。未复跑 CalculiX 全阶结果，工程精度和跨设备性能尚未验收。归档中已有低压工况涉及训练压力下限之外的外推。

## 统一工作台、VTK 与 Java 工况接入（2026-11-27）

Start-ROM.cmd 现在启动统一入口。根页面保留浏览器 ROM，/demo/ 提供原合成管网场景，两个页面可互相导航。浏览器仍可在本地求解，点击共享后提交相同入参给本机接口。VTK 和 Java 可复用同一工况 ID，也可分别提交新工况。两种工作方式均调用同一份 rom.mjs。

[ROM API v1](ROM_API.md) 定义 job 状态、模型版本、几何校验值、各结果列、单位和挂载键。原合成管网的七个管段与 liantiao 单管模型仍没有真实数据对应关系。原 VTK 合成场景的四份受保护文件及根 CMake 保持基线 SHA-256。真实 VTK 入口为 browser-rom/vtk-client/rom_vtk.py，Java 入口示例为 browser-rom/java-client/RomClient.java。

### 实际验证

- 原静态版执行新增 verify-api.mjs 时因缺少 createRomServer 导出而失败。接入后执行 node browser-rom/verify-api.mjs 退出 0，覆盖真实计算、八份 CSV、固定几何 SHA-256 和 ETag、模型版本、非法入参、压力越界与未完成工况。node browser-rom/verify-controls.mjs、所有 browser-rom .mjs 语法检查、npm --prefix web run check 均通过。原始 liantiao 数据的 verify.mjs 回归再次通过。
- 浏览器实际完成工作台与合成场景往返。输入 1.5 m/s、10 MPa 发布工况得到 988c3c45-c408-436f-92af-159af936b342。该次浏览器日志无错误。
- VTK 9.4.2 实际从同一工况 ID 导出 build/rom-vtk-988c3c45 下的 fluid.vtu、solid.vtu、integration-points.vtp。Java 以 JDK 24.0.1 运行，并用 javac --release 11 -Xlint:all -Werror 编译通过。Java 实际新建和复用工况，也成功获取了该浏览器工况。
- 对比 VTK 三份导出和 Java 下载的 CSV，671,310 个流体单元压力、31,705 个节点位移及 167,865 个积分点的应力、应变和 Von Mises，原始键和全部数值一致。VTK 文件的 job_id 和 model_id 对应 Java 清单。共同工况峰值为 0.01074511816259651 mm 与 31.59680213689079 MPa。
- 实际执行如下命令，使用已有 SDK 配置 VS 2022 x64，并重新构建两个 Release 目标。两条命令退出 0。保留既有 VTK_USE_FILE 弃用提示。

~~~powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos' -B 'E:/Source/PipeNetworkDemos/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/build' --config Release --target pipe-flow particle-flow --parallel 2
~~~

原 VTK 桌面窗口的人工验收仍未进行。新 VTK 客户端已做真实数据离屏渲染和控件回调验证，桌面真实鼠标和键盘操作尚未验收。项目内未发现既有 Java 应用源码，本次验收对象是新提供的 Java 接入客户端。工况 ID 只在本机服务的近期记录中有效，重启后需重新提交。

## 管网 ROM 示例工况与体网格切面（2026-11-27）

统一服务的 `/demo/` 现使用 `GET /api/v1/network-preview`，为七个示意管段展示同一个 liantiao 单管模型的七组独立求解结果。总览管段按入口速度着色，右侧显示真实 ROM 数值摘要。从 `/demo/?pipe=P-02` 打开管内、管外或切面会载入该段示例工况，返回时恢复该段选择。`web/Start-Demo.cmd` 仍可独立运行原合成演示。切面采用真实体单元几何，流体取单元相对压力，结构取单元内积分点最大 Von Mises。两个域各自保留原坐标单位，切面色标由工况范围固定。

### 实际验证

- `npm --prefix web run check`、`node browser-rom/verify-controls.mjs`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify-section.mjs` 均退出 0。接口验收覆盖七组工况、P-02 与同入参任务的模型版本及数据一致性、八个完整 CSV 和几何文件。14 个切面测试覆盖固定网格、折叠楔形、共面及退化情形。
- 用原 liantiao 解压目录执行 `node browser-rom/verify.mjs <liantiao>` 和 `node browser-rom/verify-mesh.mjs <liantiao>`，均退出 0。P-02 按原始单元编号逐三角形对照归档 CSV。流体中面 Z=0.285 m 的 6,880 个三角形为 106.74021685–110.09275684 Pa。结构中面 Z≈285 mm 的 2,260 个三角形为 9.36405913–26.15123748 MPa。保留 6,558 个流体表面三角形和 14,036 个结构表面三角形。
- 用 `cmd /d /c browser-rom\Start-ROM.cmd` 从项目启动正式入口 8766。应用内浏览器实际从总览选中 P-02，打开管内、管外、节点位移和两种切面。观察到流体圆盘和结构环形切面。把切面由 50% 移至 40%，再将工作基准压力由 10 改为 11 MPa，结构切面区间从 9.439929–27.00694 变为 10.38398–29.70761 MPa，色标端点保持 0–31.598 MPa。另在 8766 核对 P-07 总览峰值 37.919 MPa，跳转单管得到 5 m/s、12 MPa 和峰值 37.918543 MPa，返回后保留 P-07。
- 按上节列出的 CMake 命令重新配置 VS 2022 x64 并构建 `pipe-flow`、`particle-flow` Release。配置及构建均退出 0，保留原有 `VTK_USE_FILE` 弃用提示。四份受保护的来源文件和根 CMake 与既有 SHA-256 基线相同。本次未打开原 VTK 桌面窗口。

示意拓扑尚无对应的工程管段网格和边界耦合。七组示例均有 1,728 / 1,824 个结构载荷位置低于各自训练压力下限。此次核验覆盖归档结果、编号和浏览器显示，尚未进行新工况的全阶精度、跨设备性能或 VTK 桌面切面验收。

## 工作台入口与项目说明整理（2026-12-01）

从 8766 的管网总览选管段，再从「管段详情」打开管内流体、管外结构或切面。总览地址记录当前管段，刷新或从单管返回时可恢复。中等宽度使用左侧管段列表，窄屏使用下拉框。单管页将固定色标范围和 VTK / Java 共享折叠到「色标与结果共享」。

根 README 介绍工作台启动、项目目录与验收入口。原 VTK 动画的操作、编译及启动说明移至 `examples/README.md`。独立 Three.js 合成演示仍通过 `web/Start-Demo.cmd` 启动，CSV 示例保留其目录内的说明。

- `npm --prefix web run check`、`node browser-rom/verify-controls.mjs`、`node browser-rom/verify-api.mjs` 和 `node browser-rom/verify-section.mjs` 均退出 0，14 个切面测试通过。
- 应用内浏览器实际选择管段、从详情打开 P-03 切面、展开色标和结果共享、返回与刷新。P-03 工况为 2 m/s、10.25 MPa，切面显示 173.3616–178.8066 Pa。用窄窗口验证详情可打开并用 Escape 关闭，中等宽度下仅显示一个管段选择控件。
- 使用 `node web/server.mjs` 在 4173 启动独立合成演示，实际切换至 P-01 管内视图，界面显示入口及出口压力。
- 依照 `examples/README.md` 使用根 CMake、VS 2022 x64 和本机 VTK 9.4.2，在临时验收目录配置与构建 `pipe-flow`、`particle-flow` Release，均退出 0。四份受保护文件 SHA-256 与来源清单一致。已知 `VTK_USE_FILE` 弃用提示仍出现。此次未打开两个 VTK 桌面窗口，未从折叠面板重新提交 VTK 或 Java 作业。

## 七段独立网格和共享计算结果（2026-12-01）

原管段几何规格集中到 `web/pipe-layout.js`。每段生成独立流体和结构体网格，按 Darcy–Weisbach 压降、湿壁载荷映射和十模态线弹性求解得到场数据。liantiao 保留为归档参考模型，和管网示例共用 `operatingPoint`。

总览评估管内相对压力、管外 Von Mises 两种全网云图。进入、切换视图只读取结果，按钮显式提交单段或七段工况。总览和单管由运行 ID 关联，管段最近一次成功工况在服务运行期间保留。单管重算成功后总览换用新工况。现有 VTK 和 Java 可按同一个 ID 读取清单与数据。

### 验证

- `node browser-rom/verify-network-models.mjs` 覆盖七套正体积网格、湿壁面逐项关联、流速与压力响应，以及直管的 Darcy 压降和位移量级。旧 `verify.mjs` 用归档复核流场、结构场和截面编号；旧 `verify-api.mjs` 覆盖参考工况和旧摘要接口。
- `node browser-rom/verify-network-api.mjs` 覆盖无自动求解、显式启动七段、同工况的总览与详细数据、失败时保留已有结果和成功重算。现场应用内浏览器实测七段首次为待计算，计算后可切换全网压力和应力。P-04 由 10.5 改为 11.5 MPa 时，峰值从 142.918 变为 156.528 MPa，返回总览后工况编号和峰值与单管一致。
- VTK 9.4.2 对生成的 P-04 工况执行 `rom_vtk.py --job <id> --validate-only`，通过网格单位、SHA-256 和字段编号检查。Java `RomClient --run <id> <output>` 以同一接口下载 P-04 清单及结果，几何哈希校验通过。
- 使用根 CMake、VS 2022 x64 和本机 VTK 9.4.2 在隔离构建目录配置并构建原两个 Release 目标，均退出 0。四份受保护来源文件的 SHA-256 与来源清单相同。原两个 VTK 桌面窗口未在本轮打开。

目前七段独立使用示例材料和固定两端假设。流体忽略弯头局部阻力和高程压头，管段连接处尚无连续性或压力耦合。工程精度和全阶对照尚未验收。服务重启后，需重新计算或从已下载的清单与文件读取旧结果。

## 三维管壁同看、流向与切面（2026-12-01）

总览默认「内外同看」。开口从相机一侧逐渐揭开已求解的管壁，管内相对压力和管壁等效应力分别使用独立色标。单独色标视图保留。入口流速读取成功工况的设定参数，暂无成功工况时读取预填值。流向箭头用该设定值沿中心线移动，支持暂停，并遵从系统减少动态效果的偏好。

单管三维剖视和二维放大图共用同一批原网格切面三角形和场值。调整轴或位置时，切平面立即移动，字段提取完成后更新两处云图。剖视支持旋转、缩放、平移与重置，切面坐标使用所选域的原坐标。切面按全局 X、Y、Z 定位。

- 浏览器预览中观察总览的双层表面与两条色标，实际调整开口、暂停箭头并核对 P-07 的 5.00 m/s 入口流速。P-07 使用同一个运行编号，在三维切面上从 50% 移到 40% 或 60%，二维放大图及数值随之更新，压力与管壁应力切换成功。浏览器控制台无错误。
- 独立检查 90% 开口时的 8316 次网格射线命中，点选规则与渲染裁剪一致。Node 场景检查验证三维箭头速度、暂停及开口端点。
- `npm --prefix web run check`、`node browser-rom/verify-controls.mjs`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify-network-api.mjs` 和 `node browser-rom/verify-section.mjs` 通过，切面测试 15 项。归档回归 `node browser-rom/verify.mjs <liantiao>` 复核原场与轴向切片。
- 根 CMake 在原隔离目录重新配置、构建两个 VTK Release 目标通过，四份受保护源文件的 SHA-256 与清单一致。此轮未启动原 VTK 桌面窗口，未追加全阶流速场或水力耦合验收。

## 恢复 Pipe / Lab 界面（2026-12-01）

`/demo/` 默认进入流速总览。顶部切换总览、单管外部和单管内部，左侧管段选择贯通三个视图。单管剖切平面沿该段中心线的切向法线定位。流体读同一工况按单元编号关联的相对压力（Pa），沿程图显示截面面积加权平均。结构读同一工况按单元和积分点编号关联的 Von Mises（MPa），沿程图显示切中单元的积分点最大值。云图色标共享当前七段结果范围，滑杆移动时保持色标。单管详情保留工况参数、运行编号和完整结果链接。

- 预览服务中，P-01 的工况 `03f43f6f-7783-4fb3-b9aa-4741c5c6e2f1` 在 0%、50%、100% 处分别显示 189.8、96.552、2.8469 Pa。已观察三维取样环与右侧曲线光标联动。切换外部保持该工况编号。切换 P-02 后显示 `7c65e750-5319-4200-8a24-d1a3a23603d6` 并更新曲线，返回总览仍选中 P-02，入口流速显示 1.50 m/s。
- `npm --prefix web run check`、`node browser-rom/verify-controls.mjs`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify-network-api.mjs` 和 `node browser-rom/verify-section.mjs` 通过。独立复审验证七段的两种网格在各 101 个位置均有有效截面，共 1,414 处。原归档 `node browser-rom/verify.mjs <liantiao>` 通过，包含 U1–U5 相对压力与原结构结果对照。
- 已用根 CMake 和 VS 2022 x64、VTK 9.4.2 重新配置隔离构建目录，运行 `cmake --build <构建目录> --config Release --target pipe-flow particle-flow` 通过。四份受保护源文件 SHA-256 均符合清单。此轮桌面 VTK 窗口未开启，验收范围为构建与 Web 交互。

## 对齐旧版 Pipe / Lab 布局（2026-12-01）

以旧版浏览页面为参考恢复顶部模式切换和底栏。左栏上方集中显示量和沿程取样，右栏总览突出选中段的当前显示量，单管突出取样值、沿程读数与曲线，完整工况和结果入口收在右栏折叠区。总览入口流速使用旧版彩色粒子表现，速度及颜色读取当前工况所设的入口流速，底栏倍速只影响动画。内外同看保留开口和流向箭头。

- 用浏览器对照旧版与 ROM 预览。P-05 预览工况 `2de52c03-73e3-4e5a-af39-68a88bd22325` 的入口流速为 3.00 m/s。右栏快捷入口进入同段单管内部，入口和出口截面平均压力 3617.4 和 32.233 Pa，取样到 100% 时取样环、曲线光标及读数均到达出口。也核对了左侧「内外同看」及管壁开口显示。
- `npm --prefix web run check`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify-network-api.mjs` 通过。独立审查核对当前工况的粒子速度、暂停状态、原合成演示的粒子位置与颜色，以及全管峰值的数据来源。窄屏样式经代码审查。
- 根 CMake 使用 VS 2022 x64、VTK 9.4.2 在已有隔离目录配置成功，`cmake --build <构建目录> --config Release --target pipe-flow particle-flow` 通过。逐项检查四份原文件 SHA-256 与来源清单相同。此轮未开启桌面 VTK 窗口。

## 在当前页面计算选中管段（2026-12-01）

总览、单管内部和单管外部共用右侧工况表单。表单默认显示该管最近成功工况或预填参数，未提交输入按管段保留。点击「计算此管」后通过现有 HTTP 接口提交并跟踪对应工况编号。新工况和可用云图一同发布，失败时保留上一版结果。计算中可以切换管段，完成消息带原管段编号。窄窗口用「工况与结果」打开右栏。

- 隔离浏览器预览中，P-05 从 1 改到 2 m/s、基准压力保持 10 MPa，入口截面平均压力从 401.93 更新为 1607.7 Pa。P-05 外部视图从 2 m/s、10 MPa 改为 1.5 m/s、11 MPa，峰值从 56.478 更新为 62.125 MPa，地址仍在外部视图。随后输入 1000 MPa，页面提示模型压力超限，上一峰值和曲线保持。独立复核了切换管段后仍能看到失败通知，以及云图读取失败时保留上次数据。
- `npm --prefix web run check`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify-network-api.mjs` 通过。根 CMake 在 VS 2022 x64、VTK 9.4.2 的已有隔离目录配置并构建两个 Release 目标成功。四份受保护源文件的 SHA-256 与清单相同。未启动桌面 VTK 窗口。

## Git 源码与 liantiao 数据归档（2026-12-01）

`data/liantiao/` 保留原档 12 份 INP、102 份 CSV 及相关工况清单、数据契约、压力载荷和 U1–U5 字段，共 155 个原档文件。全部原始文件逐项校验 SHA-256，1.5 m/s、10 MPa 成功工况的 10 个网格及结果校验值也全部与原清单一致。`browser-rom/assets/` 继续提供运行所需的模型，较大的模型和数据使用 Git LFS，构建目录、旧压缩交付和本地工具排除在版本控制外。

- 已执行 `npm --prefix web run check`、`node browser-rom/verify-network-api.mjs`、`node browser-rom/verify-api.mjs`、`node browser-rom/verify.mjs`，均退出 0。归档校验覆盖七种输出字段、结构 INC、积分点编号、U1–U5 相对压力和两张网格的切面。
- 已用根 `CMakeLists.txt`、VS 2022 x64 和 VTK 9.4.2 在隔离目录配置并执行 `cmake --build <构建目录> --config Release --target pipe-flow particle-flow`，均退出 0。四份受保护文件的 SHA-256 与来源清单一致。此轮未打开桌面 VTK 窗口。
