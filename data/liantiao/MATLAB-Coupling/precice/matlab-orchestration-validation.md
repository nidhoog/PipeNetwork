# preCICE 第 4 步 MATLAB 自动调用验证

Windows MATLAB R2018b（9.5.0.944444）实测通过，MATLAB 进程退出码为 0。

```matlab
addpath(fullfile(pwd, 'MATLAB-Coupling', 'fluid'));
addpath(fullfile(pwd, 'MATLAB-Coupling', 'precice'));
fluidResult = runFluidROM(3.5);
mappedResult = runPreciceTransfer(fluidResult);
```

## 进程与结果

`runPreciceTransfer` 通过 MATLAB 内置 JVM 的 `ProcessBuilder` 直接启动 `bin/fluid_sender.exe` 与 `bin/solid_receiver.exe`。两次启动完成后才开始等待。每个子进程的 PATH 都将项目安装的 UCRT64 bin 放在首位，工作目录是本次运行目录，标准输出和标准错误合并至各自日志。调用直接传入原始壁面 CSV、现有单窗口 XML、已验证的 `validation-u3/solid-centres-3700.csv` 和目标 CSV 路径。

两个进程的日志均报告 preCICE 3.5.0、成功建立通信、成功初始化、完成第 1 个耦合窗口并 finalize。两个 Participant 的退出码均为 0。流体侧发送 945 项，结构侧接收 3700 项。MATLAB 随后调用 `writeMappedInc`。

实际输入为 [runFluidROM 导出的压力 CSV](../fluid/output/tp8027bd06_4aa2_4132_9fb2_c508232b6d93/fluid-wall-pressure.csv)。输出位于 `MATLAB-Coupling/results/velocity_3p5/attempt-5343581636076438787/`。速度目录原先已有数据及报告，每次调用在该目录下原子创建独立子目录，保护已有结果并隔离 preCICE 交换文件。

- [3700 面映射 CSV](../results/velocity_3p5/attempt-5343581636076438787/mapped-pressure-3700.csv)
- [wall_U3p5.inc](../results/velocity_3p5/attempt-5343581636076438787/wall_U3p5.inc)
- [流体完整日志](../results/velocity_3p5/attempt-5343581636076438787/fluid_sender.log) · [结构完整日志](../results/velocity_3p5/attempt-5343581636076438787/solid_receiver.log)
- [transfer-report.json](../results/velocity_3p5/attempt-5343581636076438787/transfer-report.json) · [MATLAB 运行日志](matlab-orchestration.log)

## 精度与耗时

新 INC 有 3700 条有效数据记录。与第 3 步 INC 按 `(element_id, pressure_face)` 比较，面键集合完全相同，最大绝对差 0 Pa、相对 L2 误差 0、差异面数量 0。新 INC 和映射 CSV 分别与第 3 步对应文件逐字节一致。

`mappingTime` 实测为 0.381743 秒，计时从启动第一个 Participant 到双方退出。MATLAB 从调用 `runFluidROM` 到 `runPreciceTransfer` 返回共 11.9830194 秒。

## 错误处理

默认进程超时为 120 秒，可用第二参数覆盖。任一 Participant 退出码非零会立即返回具体进程和退出码，并清理仍运行的进程。超时和其他异常也清理仍运行的进程，保留日志，并在已创建运行目录时写入失败 JSON。只有两个进程均成功退出、映射 CSV 通过 INC 写入器验证且 INC 写入成功时，结果才可标记为成功。

同一次 MATLAB 验证另以 1e-6 秒触发超时，实际返回 `status=failed` 和明确超时信息，两进程均已结束，记录退出码 0 和 1，结果中的 CSV 和 INC 路径为空。[超时实测报告](../results/velocity_3p5/attempt-4137885475978000864/transfer-report.json)

## 超时问题复核与第 4 步复测

### 根因

旧 MATLAB 日志中，耗时 0.381743 秒、退出码 0/0 的首次运行返回 `status=ok`。同一测试脚本随后明确以 `runPreciceTransfer(fluidResult, 1e-6)` 另行触发超时，第二次运行使用不同的 attempt 目录，返回 `status=failed` 及退出码 0/1。此前观察到的超时报错来自第二次调用。默认 120 秒的运行未复现误超时。[旧 MATLAB 日志](matlab-orchestration.log)

旧等待逻辑从启动第一个进程前开始计入超时，并在逐个读取进程状态后才判断时间。启动耗时占用通信预算，且超时判定可使用刚刚过期的进程快照。两个进程原本已经并发启动。stdout/stderr 直接重定向到各自文件，无待消费的输出管道。旧逻辑使用 Java 进程句柄和退出码，日志文件是否存在没有参与活跃状态判断。

### 修改位置

- [runPreciceTransfer.m](runPreciceTransfer.m#L1) 主流程在两端退出码为 0、当前日志确认单窗口结束、映射 CSV 通过现有写入器验证及 INC 回读一致后，返回 `status=success`。
- [launch](runPreciceTransfer.m#L97) 保留直接启动、独立文件重定向和每个子进程的 UCRT64 PATH，明确报告启动失败的程序路径。
- [waitForPair](runPreciceTransfer.m#L122) 在两个句柄都已取得后开始通信超时计时，以 JRE 的限时 `waitFor` 等待，并在达到截止时间时重新读取两端状态和退出码。终态优先于超时报错；超时报错列出仍运行的程序。
- [stopProcess](runPreciceTransfer.m#L152) 仅终止仍存活的进程，并等待确认终止。每次继续使用独立 attempt 目录。[校验函数](runPreciceTransfer.m#L160)

### 真实复测

MATLAB R2018b 使用默认超时重新执行 `runFluidROM(3.5)` 和 `runPreciceTransfer(fluidResult)`，MATLAB 退出码 0，返回 `status=success`。FluidROM 和 SolidReceiver 均退出为 0，preCICE 3.5.0 完成 1 个窗口，无超时。映射和进程等待耗时 0.3359143 秒，流体预测至 INC 生成耗时 11.3602611 秒。

[本次运行报告](../results/velocity_3p5/attempt-1675379740423722411/transfer-report.json) 中的当前输入路径为 `fluid/output/tpb23788c0_7095_4a8a_9749_2d8a595fe377/fluid-wall-pressure.csv`（相对于 MATLAB-Coupling）。[映射 CSV](../results/velocity_3p5/attempt-1675379740423722411/mapped-pressure-3700.csv) 和 [INC](../results/velocity_3p5/attempt-1675379740423722411/wall_U3p5.inc) 均含 3700 个完整面键和有限压力。与第 3 步按面键比较，最大绝对差 0 Pa、相对 L2 误差 0、差异面 0。两份输出也分别与第 3 步的对应文件逐字节一致。[真实复测日志](matlab-orchestration-retest.log)

### 失败场景实测

| 场景 | 实测结果 |
| --- | --- |
| 压力 CSV 缺失 | 返回 failed 和 `Wall pressure CSV is missing.`；两端均未启动 |
| 第二个 Participant 无法启动 | Windows CreateProcess 报错 216，返回 failed 并指出程序路径；已启动的发送端终止，退出码 1 |
| 接收端异常退出 | 返回 failed，明确报告 SolidReceiver 退出码 23；发送端终止，退出码 1 |
| 两个进程真超时 | 两端运行至 0.25 秒截止后仍存活，返回 failed 并列出两端；两端终止并取得退出码 1/1 |

后三项在隔离目录中运行调度器副本，仅调整 DLL 安装路径的定位并使用故障注入用的可执行文件。实际 Participant 和 XML 保持原样。每项均未发布成功的 CSV 或 INC 路径。临时测试目录已清理，测试结果保存在 [MATLAB 故障测试日志](matlab-orchestration-failures.log)。
