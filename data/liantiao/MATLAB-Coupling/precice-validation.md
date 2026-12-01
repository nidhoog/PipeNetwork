# 第三阶段 · 单次 preCICE 压力传输验证

**本机执行结果为 `runtime-unavailable`。** MATLAB 已生成并交付 3.5、1、3、5 m/s 的壁面 CSV，监督程序已读取 945 个流体面心和恢复 3700 个结构接收面心。四次运行均在依赖探测阶段停止，两个 Participant 均未启动。945→3700 的实时映射、与历史 INC 的端到端对比以及 3.5 m/s 的 INC 生成均未通过运行验收。没有用离线映射填充输出。

## Windows 环境

- MATLAB 9.5.0.944444（R2018b）能够执行。C++ MEX 已安装配置数为 0，MATLAB 路径未发现 `precice.Participant` 或 `precicef`。PATH 上的 Amesim `g++` 为 32 位 MinGW，未找到 `cl`、`clang++`、CMake、MSYS2 pacman 或 preCICE 命令。常见 MSYS2 和 Visual Studio 安装路径未发现安装；在工作区、当前 Python 和 MATLAB 安装中未找到可用的 preCICE Windows 库、C++ 头文件或 MATLAB MEX。原项目日志来自 Linux preCICE 3.3.1。
- Windows `py -3.12` 解析为 `F:/ruanjian/Python312/python.exe`。实测 `precice` 和 `numpy` 均不可导入。需要匹配的 Windows x64 preCICE 3 核心及 DLL 依赖、能链接该核心的 `pyprecice` 和同解释器的 NumPy。现有 Python、编译器和 MATLAB 未做安装或覆盖。
- 可采用独立 MSYS2 UCRT64 环境。Windows 核心可用包 `mingw-w64-ucrt-x86_64-precice`，包含核心 DLL、C++ 头文件及 CMake 配置。另在同一架构和工具链的 Python 环境选用或构建与核心版本匹配的 `pyprecice`，安装 NumPy 后先验证两个模块的导入和 `precice.Participant` API。MSYS2 核心包本身未列出 Python 扩展，绑定的 Windows 构建尚未在本机验证。若采用独立 C++ Participant，可用同一 UCRT64 工具链链接 `precice::precice`，该做法需另行适配调用。官方 MATLAB 绑定需要预装核心并编译 MEX，本阶段采用外部进程接口。 [MSYS2 UCRT64 核心包](https://packages.msys2.org/packages/mingw-w64-ucrt-x86_64-precice) · [preCICE Python 绑定](https://precice.org/installation-bindings-python.html) · [preCICE MATLAB 绑定](https://precice.org/installation-bindings-matlab)

## 实现及调用

`precice/runPreciceTransfer.m` 启动监督程序 `run_transfer.py`。它预检运行环境，为每次执行分配独立 sockets 工作目录，并同时启动 `participant.py` 的 FluidROM 和 SolidReceiver 角色。监督程序检查退出码，一方失败或超过默认 120 秒时终止仍在运行的子进程。通过两端完成和结果校验后，才发布 INC 和映射 CSV。两个参与者共享单窗 `precice-config.xml`，复用原 serial-explicit、sockets 以及 read/consistent nearest-neighbor。FluidROM 初始化后写入 Pressure，并调用 advance 发送首窗末端数据。SolidReceiver 在初始化期间等候这批数据，初始化返回后以窗长作为相对读取时间采样，再 advance 并结束。双方各调用一次 advance。 [preCICE 串行耦合数据流](https://precice.org/docs/couple-your-code/step-by-step/coupling-flow/)

在工程根目录运行以下 MATLAB 调用。默认使用 `py -3.12`，具备匹配运行环境时设置 `PRECICE_PYTHON` 为该 Python 可执行文件的绝对路径，并确保该进程可以找到对应核心 DLL。

```matlab
addpath(fullfile(pwd, 'MATLAB-Coupling', 'fluid'));
addpath(fullfile(pwd, 'MATLAB-Coupling', 'precice'));
fluidResult = runFluidROM(3.5);
mappedResult = runPreciceTransfer(fluidResult);
disp(mappedResult);
```

结果字段为 `status`、`incPath`、`mappedPressurePath`、`sourceMeshCount`、`targetMeshCount`、`mappingTime`、`errorMessage`。时间为从启动子进程到退出的秒数，运行环境检查前置失败时为 0。网格计数表示已加载数据量。`status=ok` 才表示两个参与者完成并且映射输出通过校验。第一次执行写入 `results/velocity_3p5/`，同一速度后续运行放在其独立 `attempt-*` 下，避免覆盖先前证据。

## 数据与验收

`transfer_data.py` 直接读取第二阶段 CSV 的对齐列 `X_mm,Y_mm,Z_mm` 并转换为米。逐面检查坐标、owner 以及有符号的 `p_Pa` 与 MPa、运动压力的单位关系。发送 `p_Pa` 原值。接收端由原 `CalculiX_pipe_U1-U5.zip` 内的 Y 轴 `pipe_U5.inp` 和历史 U5 INC 的元素号、局部面号提取原面三节点并求面心，无需创建替代网格。恢复的 3700 个坐标互异，Y 轴范围约 −0.2828193 至 0.2828193 m，X/Z 均在 ±0.05 m 内。此前第一阶段的距离统计、原坐标系及其与历史运行的一致性见 [file-audit.md](file-audit.md)。

| 速度 (m/s) | 当前 MATLAB 发送数据与历史发送压力最大差 (Pa) | 历史 INC 独立格式校验 | 本机 preCICE |
|---:|---:|---|---|
| 1 | 5.0001e-11 | 3700/3700 键相同，重写后逐键差 0 Pa | 运行环境缺失 |
| 3 | 4.9897e-10 | 3700/3700 键相同，重写后逐键差 0 Pa | 运行环境缺失 |
| 5 | 4.9899e-09 | 3700/3700 键相同，重写后逐键差 0 Pa | 运行环境缺失 |
| 3.5 | 无历史参考，实测源压力 −24.1567208674 至 979.2757209955 Pa | 945 条源数据完整 | 运行环境缺失 |

上表的格式校验用历史 INC 既有值在临时目录往返测试 INC 和 CSV 写入、键集以及逐面比较器，临时输出已清理。另验证校验器可拒绝交换 Y/Z、错误长度和压力单位、非有限压力及重复面键。在可用运行时上分别调用 U1、U3、U5，监督程序将实际 preCICE 输出按 `(element_id,pressure_face)` 比较原 INC，要求 3700 键集一致且最大绝对差 ≤1e-8 Pa。3.5 m/s 要求 3700 条有限且唯一的映射记录，CSV 与 INC 逐键一致，每个映射压力均能在源压力中找到。

本次 [3.5 m/s 运行报告](results/velocity_3p5/transfer-report.json) 与输入 CSV、两个未启动日志已保存在目标目录。`wall_U3p5.inc` 和 `mapped-pressure-3700.csv` 尚未生成。历史 1、3、5 m/s 的依赖探测记录在各自结果目录。

## 下一阶段接口

真正的传输成功后，MATLAB 总控可把 `mappedResult.incPath` 交给现有 C++ ROM 的 `pymor_predict_file`。INC 第一行为独立的 `*DLOAD`，随后为 3700 行 `element_id, Pn, pressure_Pa`。并行导出的映射 CSV 保留元素号、局部面号、米制坐标和 Pa。后续由 ROM 对 3700→1824 执行其已有映射。原历史输入含负表压，现有 ROM 对原始 Pa 文件的非诊断模式拒绝超出包络的映射压力，正式调用前仍需确认载荷基准和 ROM 输入约定。本阶段保持压力符号和原值，未调用 ROM。

