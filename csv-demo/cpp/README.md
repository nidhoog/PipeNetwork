# CSV 管道云图 · C++ / VTK

这是与 Python 版本读取**同一套五份 CSV**的 C++17 示例，运行不需要 Python。它有一个 VTK 窗口，可以点击左上页签或按 `1 / 2` 切换。

默认窗口 **900×600**，画面只保留两个切换按钮、三维管道和色值指示。

| 模式 | 内容 | 色值指示 |
| --- | --- | --- |
| 1 · OUTER / STRESS | 完整外壁，应力热点 | 实际 CSV 的最小/最大值，MPa |
| 2 · INNER / PRESSURE | 剖开前侧约1/3管壁，露出内壁压强 | 实际 CSV 的最小/最大值，kPa |

切换时保持相机，右侧色标与单位同步变化。灰色管口/切口用于表达壁厚，没有结果值。数据是一个稳态工况的编造表面场；内壁不是三维流体体网格，应力类型尚未约定，未执行 CFD 或结构求解。

## 本机编译与运行

使用 Visual Studio 2022 x64、CMake 和已有 VTK9.4.x SDK。在 PowerShell 中执行：

```powershell
& 'D:/Program Files/CMake/bin/cmake.exe' -S 'E:/Source/PipeNetworkDemos/csv-demo/cpp' -B 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build-compact' -G 'Visual Studio 17 2022' -A x64 -DVTK_DIR='E:/Source/youqiao/VTK/INSTALL/lib/cmake/vtk-9.4'
& 'D:/Program Files/CMake/bin/cmake.exe' --build 'E:/Source/PipeNetworkDemos/csv-demo/cpp/build-compact' --config Release --target csv-pipe-viewer --parallel 2
```

构建完成后双击 **`Start-Cpp-Demo.cmd`**，或 `build-compact/Run-CSV-Pipe-Release.cmd`。程序位于 `build-compact/bin/Release/csv-pipe-viewer.exe`，五份 CSV 会复制到旁边的 `data/`。建议使用启动入口，它仅为当前子进程补充 CMake 选择的 VTK DLL 目录，不修改系统 PATH。

换电脑时替换命令中的项目、CMake 和 VTK_DIR 路径，并使用新的构建目录。SDK保持项目外部，不自动下载依赖或复制整个SDK；也没有把 EXE/构建缓存纳入源码包。运行还需要本机对应的 VTK DLL 和 Visual C++ 运行库。

## 操作

- 点击页签或 `1 / 2`：管外应力 / 管内压强。
- 鼠标左键旋转、中键平移、右键或滚轮缩放。
- `R`：恢复初始视角；`S`：保存当前画面到 EXE 旁 `screenshots/`；`Q` / `Esc`：退出。

启动入口也可传参，例如在 PowerShell 中：

```powershell
./Start-Cpp-Demo.cmd --view pressure
./Start-Cpp-Demo.cmd --data 'E:/Source/PipeNetworkDemos/csv-demo/data' --validate-only
./Start-Cpp-Demo.cmd --view pressure --screenshot 'E:/Source/PipeNetworkDemos/csv-demo/cpp/pressure.png' --render-only
```

`--validate-only` 检查 CSV 并打印数量、单位和范围，不创建渲染窗口；`--screenshot FILE` 保存首帧后继续交互，搭配 `--render-only` 导出后退出。默认数据目录为 EXE 旁的 `data/`。数据更新后可重新构建复制，或直接使用 `--data` 指向原数据目录。

## 源码与接口

- `Dataset.h / Dataset.cpp`：仅使用 C++ 标准库读取并校验五份 CSV。
- `main.cpp`：VTK 网格、颜色映射、色标和单窗口交互。
- `CMakeLists.txt`：独立构建和生成按配置的启动入口。

字段与拓扑见上级 [SCHEMA.md](../SCHEMA.md)。此示例针对等径、规则环采样的单管；它直接使用 CSV 坐标/结果，不在 C++ 中重新编造数值。任意有限元网格、单元结果或体场需要另约数据格式。

原项目根 CMake 和四份保留的 C++ 来源文件保持原样；这个新增示例使用自己的 CMake 工程。实际核验和未验收范围见项目根 `docs/HANDOFF.md`。
