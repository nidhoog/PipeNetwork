# preCICE 环境与单窗口配置验证

验证日期为 2026-11-26。命令在 Windows PowerShell 中从项目根目录
`E:\abaqus\calculix\guanjie\ROM-Z0-New\liantiao` 执行。

## 实际执行的命令

```powershell
$prefix = (Resolve-Path precice/msys2/ucrt64).Path
$env:Path = "$prefix\bin;$env:Path"
& "$prefix/bin/g++.exe" --version
& "$prefix/bin/g++.exe" -dumpmachine
& "$prefix/bin/precice-version.exe"
& "$prefix/bin/precice-config-validate.exe" pipe_precice_steady/precice-config.xml
& "$prefix/bin/precice-config-validate.exe" MATLAB-Coupling/precice/precice-config.xml
```

验证器将探索性调用中的 `--help` 当作文件名并报无法打开。上面两条提供真实 XML 路径的验证命令均返回 `0`，并输出 `No major issues detected`。

| 文件 | 时间窗口数 | 窗口大小 | preCICE 3.5.0 验证结果 |
| --- | ---: | ---: | --- |
| `pipe_precice_steady/precice-config.xml` | 5 | 1 | 通过 |
| `MATLAB-Coupling/precice/precice-config.xml` | 1 | 1 | 通过 |

单窗口 XML 由历史 XML 派生，唯一内容变更是将 `max-time-windows` 从 `5` 改为 `1`。仍采用串行显式耦合，`FluidROM` 从三维 `Fluid-Wall` 向 `SolidReceiver` 传输标量 `Pressure`。接收方通过读取方向的 `nearest-neighbor` / `consistent` 映射将压力映射到三维 `Solid-Wall`。

历史 XML 的 SHA-256 在操作前后均为
`6C29E91488C230074D1BAEE5831FEDA8D6F5DD6A32E200748DB23ED206F28DB3`。

## 编译、链接与 DLL 加载

- GCC 为 MSYS2 UCRT64 GCC 16.2.0（Rev7），目标为 `x86_64-w64-mingw32`。
- 版本工具 `precice/msys2/ucrt64/bin/precice-version.exe` 返回 `0`，报告 preCICE 3.5.0。其版本字符串同时包含构建时 Git 信息字段 `no-info [git failed to run]`。
- 临时 C++17 探针包含 `include/precice/Participant.hpp` 和 `include/precice/Tooling.hpp`，仅调用 `precice::getVersionInformation()`。实际命令如下，`$tmp` 是项目根目录下的临时目录，探针文件随后清理。

```powershell
& "$prefix/bin/g++.exe" -std=c++17 "-I$prefix/include" "$tmp/probe.cpp" "$prefix/lib/libprecice.dll.a" -o "$tmp/probe.exe"
& "$tmp/probe.exe"
```

编译和链接返回 `0`，验证了 C++ 头文件和 `lib/libprecice.dll.a`。探针运行返回 `0`，输出 preCICE 3.5.0，验证了 `bin/libprecice.dll` 及其运行时依赖可加载。探针未构造 Participant 或启动 preCICE 通信。

本机工具链具备下一步编译 FluidROM 和 SolidReceiver 两个 Participant 的条件。本次验证范围为工具链和 XML。
