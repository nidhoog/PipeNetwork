# 后续接手约定

本项目是两个现有 VTK Demo 的独立整理，不是新的工程引擎。先读 `README.md`、`docs/HANDOFF.md` 和 `docs/SOURCE_MANIFEST.md`。

## 本次边界

- 工作目录为 `E:/Source/PipeNetworkDemos`。原目录 `E:/Source/aobos/aoboskills` 仅作为来源，不得因本项目整理而修改、清理或重新构建。
- `examples/pipe-flow` 与 `examples/particle-flow` 中的四份原文件应保持来源清单中的 SHA256。未来如需修复源码，应取得明确的新任务授权，更新变更与来源记录，不要悄悄改成新的算法。
- 两个可执行目标仍为 `pipe-flow` 和 `particle-flow`。保持纯 VTK、C++17，不引入 Qt、OCCT、Smlib、3dengine 或外部模型数据。
- SDK、构建缓存和可执行文件不属于源码。不要复制整个 SDK 或旧 build，不下载依赖、不改 SDK、不修改系统 `PATH`。
- 没有明确要求时，不初始化 Git、不提交、不推送、不删除来源或其他文件；不要擅自添加 MIT 等许可证。

## 构建和核验

使用根 `CMakeLists.txt`，按 README 中的 PowerShell 命令配置 VS 2022 x64、VTK 9.4.x 并构建 Release。每种配置的双击启动入口在构建目录生成，运行库目录来自 CMake 已选择的 VTK 导入目标，不依赖原示例目录。

核验应覆盖四份来源文件 SHA256、CMake 配置与两个 Release 目标构建。只有实际打开窗口并观察过才可记录 GUI 验收通过；截图、外观、交互和性能不能由“编译成功”代替。不要为了此次提取新增源码测试钩子。

`pipe-flow` 的截面快捷键为 `A` / `D`，不存在滑块；`particle-flow` 无自定义快捷键且没有截面/速度色标。两者均为合成动画，不应描述成 CFD 或电流数值求解。

## 交接记录

把实际执行的命令、成功或失败结果、未验收范围和已知问题写入 `docs/HANDOFF.md`，不得预填通过。构建脚本有变动时应进行独立代码审查；未来若改 C++ 源码，应补充相应的源码审查与适当验证。
