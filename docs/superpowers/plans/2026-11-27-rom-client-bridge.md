# ROM Client Bridge Implementation Plan

**Goal:** 从项目工作台为 VTK 和 Java 提供真正的 liantiao ROM 工况及结果。

**Architecture:** 本机服务使用与浏览器共用的 rom.mjs。按模型版本复用固定几何，按工况发布结构化清单和字段数据。VTK、Java 独立消费已确定的接口。

**Tech Stack:** Node.js、HTTP、UTF-8 CSV、Python VTK 9.4、Java HttpClient。

1. 以 docs/ROM_API.md 固定参数、状态、网格和场数据接口。从原静态服务请求 GET /api/v1/model，确认缺失。
2. 在 browser-rom/result-api.mjs 与 rom-native-worker.mjs 实现接口及计算任务。接入 serve.mjs。通过 verify-api.mjs 检查负例、真实 1.5 m/s 工况、资产和字段。
3. 在 browser-rom/vtk-client 与 browser-rom/java-client 实现消费者，分别验证实际工况数据、编号和单位。
4. 在原展示与 ROM 工作台之间连通导航，提供同工况发布入口。保留原有计算入口、两个 VTK 示例源文件和根构建目标。实跑浏览器及原构建并更新交接。
