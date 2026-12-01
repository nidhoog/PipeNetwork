# 来源与完整性清单

来源目录：`E:/Source/aobos/aoboskills/.claude/skills/aobo/examples`。

来源核对日期：2026-11-06。仅提取下列四份原文件；没有将原 build、旧 EXE、SDK、Smlib 或 3dengine 代码纳入新项目。以下 SHA256 是对原文件计算的基线，是否与提取文件一致须以验收记录为准。

| 原文件（相对来源目录） | 新文件（相对项目根目录） | 字节数 | 原最后修改时间（UTC） |
| --- | --- | ---: | --- |
| `pipe-flow/main.cpp` | `examples/pipe-flow/main.cpp` | 29932 | 2026-05-25 08:15:25 |
| `pipe-flow/CMakeLists.txt` | `examples/pipe-flow/CMakeLists.txt` | 670 | 2026-05-25 07:26:09 |
| `particle-flow/main.cpp` | `examples/particle-flow/main.cpp` | 23500 | 2026-05-25 09:08:43 |
| `particle-flow/CMakeLists.txt` | `examples/particle-flow/CMakeLists.txt` | 682 | 2026-05-25 08:17:48 |

```text
pipe-flow/main.cpp
D5A14C82B23773DF67D6F8A2C0AF3341284A40DAB58DCAA4AE2041D379B893D7

pipe-flow/CMakeLists.txt
BBECD26DFB8A5F589AFADE66EAA775E381791A4648BBB35225FFB17A3CD89E9E

particle-flow/main.cpp
7DDCA683C635F39A2A0ABA3FAF5DA3AA94932C79C3444FAB544F28A028D8D6B3

particle-flow/CMakeLists.txt
17FC78FDE185CBFD63A745CBC781D62122ED97D4BD516293BB09E9F338504851
```

逐项核验示例：

```powershell
$sourceRoot = 'E:/Source/aobos/aoboskills/.claude/skills/aobo/examples'
$projectRoot = 'E:/Source/PipeNetworkDemos'
foreach ($demo in 'pipe-flow', 'particle-flow') {
    foreach ($name in 'main.cpp', 'CMakeLists.txt') {
        $sourceHash = (Get-FileHash -LiteralPath "$sourceRoot/$demo/$name" -Algorithm SHA256).Hash
        $copiedHash = (Get-FileHash -LiteralPath "$projectRoot/examples/$demo/$name" -Algorithm SHA256).Hash
        if ($sourceHash -ne $copiedHash) { throw "Source mismatch: $demo/$name" }
        Write-Host "$demo/$name $copiedHash"
    }
}
```

原示例未在这四个文件中提供独立许可证，本项目不据此推定可公开再分发，也不自动添加开源许可。
