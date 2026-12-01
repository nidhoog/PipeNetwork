# 管网 Demo 独立整理计划

日期：2026-11-06。用户要求将找到的 pipe-flow 与 particle-flow 整理为一个独立项目，供新对话接手。

## 边界

- 新目录为 `E:/Source/PipeNetworkDemos`，原 aoboskills 目录及其中 build 保持不变。
- 两份 main.cpp 与原有子项目 CMakeLists.txt 保持逐字节一致；不重构算法，不引入 Qt、OCCT 或引擎工程。
- 保留两个独立可执行目标，新增最小的根构建入口、中文说明和交接记录。
- 不复制整个 SDK、旧 build 缓存或 Debug 生成物；不自动提交、推送、下载、删除。
- 如实说明场景/流动为程序生成的演示，不宣称真实 CFD 或实测数据。

## 执行与验收

- [x] 四个原文件已机械复制到 `examples/pipe-flow` 与 `examples/particle-flow`，记录原路径、时间与 SHA256。子代理写权限未继承，由主代理仅代为执行复制及应用子代理补丁。
- [x] 子代理新增根 CMakeLists.txt、.gitignore、README.md、AGENTS.md、docs/HANDOFF.md，及必要的最小运行入口；所有生成物留在 build 下。
- [x] 主代理对比四份源码 SHA256，检查原文件未变、构建无原项目源码依赖，使用现有 VTK 9.4.2 构建两个 Release 目标。
- [x] 独立规格/质量审查通过；主代理复核静态启动依赖并写明实际验证范围，新项目可交给用户。

此为现有项目的提取整理，不新增建模/渲染功能或自动化像素验收。没有运行过的界面路径不得写成已通过。
