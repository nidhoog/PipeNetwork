# CSV VTK C++ Demo Implementation Plan

**Goal:** 提供现有 CSV 管道云图的 C++17/VTK 版本，单窗口切换管外应力/管内压强并显示对应色标。

**Architecture:** 新增独立 `csv-demo/cpp/`，自带 CMake、CSV 读取器与 VTK 交互程序，直接读取 `../data/`。不改根构建与四份保留 C++ 来源文件；独立目标 `csv-pipe-viewer` 不加入根目标列表。沿用已确认的五份 CSV 与英文 VTK 页签，入口支持指定数据目录和初始模式。

**Tech Stack:** C++17、VS2022 x64、现有 VTK9.4.2 SDK；无新增下载、Qt、Python 运行依赖。

用户追加界面收敛：默认900×600，画布仅保留两个切换按钮、三维模型和带单位刻度的色标；移除标题/副标题/信息/帮助文字。快捷键保留，在README说明。

- [x] 定义纯标准库 Dataset 接口；CSV 读取实现检查单位、数量、有限值、半径和三角索引，错误返回非0。
- [x] 实现一个 VTK renderer/window，页签与1/2切换、相机保留、内壁剖开、动态 LUT/MPa/kPa 色标；R重置、S截图、Q退出。
- [x] 独立 CMake 从导入目标生成按配置运行库入口，附方便启动入口及中文 README。使用已有 SDK 构建 Release。
- [x] 通过有效数据与破损副本核验读取器；导出两模式的 VTK 渲染图并观察，核验真实事件派发切换；区分离屏与桌面 GUI 验收。
- [x] C++ 专项与独立构建代码审查，修复实质问题并回归；核验原四 SHA256 与原两 Release 目标，记录 HANDOFF 并打包纯源码/数据。

最终构建采用独立 `csv-demo/cpp/build-compact/`：旧build的EXE在其他运行会话被占用且不能结束，保留旧进程/缓存，不升级权限。启动入口和README已统一指向新目录。最终配置/Release构建、入口validate-only、两模式render-only退出均为0。产出14文件源码/数据包，不含任何SDK、缓存、EXE或Python运行依赖。实际桌面GUI实操未验收，详见HANDOFF。

本次为已授权的效果 Demo，不新增原项目源码测试钩子，不初始化 Git、不提交、不下载依赖。验证以独立命令和临时数据副本完成；仅实际桌面观察和操作完成才记录 GUI 验收通过。
