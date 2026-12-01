# 独立 VTK 动画示例

本目录包含两个用纯 VTK 和 C++17 编写的动画示例。使用项目根目录的 CMake 构建。源文件及校验记录见 [来源清单](../docs/SOURCE_MANIFEST.md)。

## 演示内容

| 目标 | 内容 | 交互 |
| --- | --- | --- |
| `pipe-flow` | 左侧三维管道、流线、箭头与 350 个流动粒子；右侧 200×200 采样截面及速度色标 | `A` / `D` 调整截面位置，步长 0.3；窗口需有焦点。相机使用 VTK 默认鼠标交互 |
| `particle-flow` | 两条水路、回流水路、两条电流路径和一条立管，共六条路径、2300 个粒子的动画，控制台输出 FPS 等信息 | 无自定义快捷键；相机使用 VTK 默认鼠标交互 |

路径、粒子速度与截面数值均由代码合成，用于展示渲染效果，不是 CFD、电流求解或实测结果。`particle-flow` 没有截面、速度色标或可见流管；不要将两个 Demo 的功能混用。

## 本机构建

需要 Visual Studio 2022 的 C++ 工具链、Windows SDK、CMake 和兼容的 VTK 9.4.x SDK。当前本机可用 SDK 为 VTK 9.4.2（实际验收情况见 [交接记录](../docs/HANDOFF.md)）。SDK 保留在项目外，不会自动下载或复制。

在 PowerShell 中执行：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos' -B 'E:/Source/PipeNetworkDemos/build' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/build' --config Release --target pipe-flow particle-flow
```

根构建要求 VTK 9.4.x，没有将本机 SDK 路径写死在 CMake 中。换电脑时，将命令中的项目路径、CMake 路径和 `VTK_DIR` 替换为实际位置；建议使用新的构建目录，不沿用其他电脑或旧原项目的缓存。默认输出为 `build/bin/Release/pipe-flow.exe` 与 `build/bin/Release/particle-flow.exe`。

## 双击启动

配置完成后，构建目录会生成以下两个入口；先完成上面的 Release 构建，再双击：

- `build/Run-pipe-flow-Release.cmd`
- `build/Run-particle-flow-Release.cmd`

入口定位本次构建的 EXE，从已配置的 VTK 导入目标获取 DLL 所在目录，只为当前启动进程临时补充 `PATH`，不修改系统环境变量。不需要旧 aoboskills 目录。删除或移动 VTK SDK 后须重新配置，移动项目后也应在新路径重新配置、构建。

本机 VTK DLL 目录为 `E:/Source/youqiao/VTK/INSTALL/bin`。直接双击 EXE 可能因查找不到 DLL 而失败，优先使用上面的入口。此项目不是包含所有运行库的便携发布包；Visual C++ 运行库及 VTK 的相关依赖仍须在当前机器可用。

## 已知限制与来源

- 原 `pipe-flow` 控制台提示误称可以拖动滑块；实际没有滑块，请用 `A` / `D`。
- `pipe-flow` 固定更新量使用 `dt=0.016`，但计时器间隔为 33 ms，因此画面运动不代表真实时间尺度。
- `pipe-flow` 的回流流管最大值为 2.5，截面中使用 2.8，当前展示口径不一致；短连接管只有表面，没有各自的粒子。
- `particle-flow` 的控制台 `Render` 耗时是渲染调用的耗时统计，不是精确的 GPU 计时。
- 原子项目仍保留 `include(${VTK_USE_FILE})`，新 VTK 可能报告弃用警告；本次没有修改四份原文件来消除警告。

原路径、时间与 SHA256 见 [来源清单](../docs/SOURCE_MANIFEST.md)；本次整理状态、待验收项和后续边界见 [交接记录](../docs/HANDOFF.md)。原示例文件日期为 2026-05-25。本次未补写或推定开源许可证，转发或发布前请确认原项目及 VTK 等依赖的授权。
