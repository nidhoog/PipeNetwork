# preCICE 第 2 步 Participant 验证

在 Windows 工作区使用 MSYS2 UCRT64 GCC 16.2.0 和 preCICE 3.5.0，完成了 U3 工况的一次真实压力传输。

| 验收项 | 实测结果 |
| --- | --- |
| C++ 编译及链接 | 两个程序均成功，编译命令退出码均为 0 |
| preCICE DLL | `precice/msys2/ucrt64/bin/libprecice.dll`，两个进程的运行时 API 均报告 3.5.0 |
| FluidROM | 注册 945 个 Fluid-Wall 顶点，发送 945 个 Pressure 标量，退出码 0 |
| SolidReceiver | 注册 3700 个 Solid-Wall 顶点，接收 3700 个映射后的 Pressure 标量，退出码 0 |
| 通信 | 双方均报告主、次通信连接成功和初始化完成，日志中无通信错误 |
| 耦合窗口 | 双方均完成第 1 个窗口，终止时间为 1，均完成 finalize |
| 输出 | [mapped-pressure-3700.csv](validation-u3/mapped-pressure-3700.csv)，3700 行数据，含 element_id、pressure_face、x_m、y_m、z_m、p_Pa |
| 压力验证 | 3700 项均为有限值，无 NaN 或 Inf。独立按坐标查找最近源面心，3700 项均与该源面压力精确相等 |
| 发送与接收压力范围 | 均为 −17.2939839427585 至 701.071088555813 Pa |

## 输入与日志

- 流体输入为 `MATLAB-Coupling/results/velocity_3/fluid-wall-pressure.csv`。使用现有 `transfer_data.load_fluid` 核对面 ID、坐标、单位及参考 U3 压力。发送程序直接读取 `p_Pa`，并使用 `X_mm,Y_mm,Z_mm` 除以 1000 得到与结构一致的坐标。
- 结构输入为 [solid-centres-3700.csv](validation-u3/solid-centres-3700.csv)。通过现有 `transfer_data.load_solid()` 导出此前验证的面心。该函数读取历史 U5 面键，以及 `pipe_precice_steady/CalculiX_pipe_U1-U5.zip` 中的 `pipe_U5.inp` 节点与单元连接关系。输出 CSV 中每行的面键和坐标均与此输入一致。
- 完整标准输出及标准错误已合并到 [FluidROM 日志](validation-u3/fluid_sender.log) 和 [SolidReceiver 日志](validation-u3/solid_receiver.log)。
- 两个程序共用现有 [单窗口 XML](precice-config.xml)。串行显式耦合下，FluidROM 在 initialize 后写入，并通过 advance 发送窗口末数据。SolidReceiver 在 initialize 中收到该数据，随后以相对时间 1 读取映射结果，再 advance 并 finalize。日志确认了读取方向的 nearest-neighbor 映射和 t=1 的 Pressure 样本。
- 本次验证在 CSV 处结束。与历史 INC 的逐面比较留到第 3 步。

## 编译与运行

从项目根目录执行的编译命令如下。

```powershell
$prefix = (Resolve-Path precice/msys2/ucrt64).Path
$env:Path = "$prefix\bin;$env:Path"
$dir = 'MATLAB-Coupling/precice'
New-Item -ItemType Directory -Force "$dir/bin" | Out-Null
foreach ($name in 'fluid_sender','solid_receiver') {
    & "$prefix/bin/g++.exe" -std=c++17 -O2 -Wall -Wextra -pedantic "-I$prefix/include" "$dir/$name.cpp" "$prefix/lib/libprecice.dll.a" -o "$dir/bin/$name.exe"
}
```

实测由 Python 标准库 subprocess 同时启动两个独立进程，公共工作目录为 `MATLAB-Coupling/precice/validation-u3`，超时设为 30 秒。以下路径相对于该运行目录，等价于实测使用的绝对路径。

```text
../bin/fluid_sender.exe ../precice-config.xml ../../results/velocity_3/fluid-wall-pressure.csv
../bin/solid_receiver.exe ../precice-config.xml solid-centres-3700.csv mapped-pressure-3700.csv
```

运行时 DLL 版本字符串包含构建版本附带的 Git 信息字段 `no-info [git failed to run]`。两个进程均正常退出。
