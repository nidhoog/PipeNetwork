# preCICE 第 3 步 INC 格式与数值验证

U3 与 3.5 m/s 均生成独立 INC。两个 INC 各含 3700 个唯一受压面，缺失面、额外面、NaN 或 Inf 均为 0。面键与第 2 步验证的结构接收面清单及现有 load_solid() 恢复结果一致。

## 格式、精度与解析器

- 历史 [wall_U3.inc](../../pipe_precice_steady/mapped_loads/wall_U3.inc) 第一行为 `*DLOAD`，随后正好 3700 条三列记录，无其他控制行。单元号是十进制正整数，面号为大写 `P1` 至 `P4`。历史 transfer_pressure.py 以 `.12g` 输出压力，即最多 12 位有效数字。
- 历史脚本将输入 MPa 乘以 1e6 后写入 Pa。流体端历史耦合坐标由 mm 换算到 m，结构端用 m。INC 只包含面键和压力。按相同面键比较确认两个 U3 文件使用相同压力单位及符号约定。
- MATLAB [writeMappedInc.m](writeMappedInc.m) 验证面键完整性与压力有限性，并原样写入 CSV 的压力数字文本，保留双精度往返所需位数。两个新 INC 均逐面通过原始压力文本及解析后双精度值的精确回读。压力转换系数为 1，偏置为 0 Pa。
- 将当前 `C++/src/PressureReader.cpp` 和 `C++/src/ModelIO.cpp` 编译进临时验证程序，实际调用 `pymor::read_dload`。Python 使用工作区现有 `transfer_data.read_inc`，这是本工作区中可用的 Python DLOAD 解析函数，其函数名为 `read_inc`。两者均成功解析历史 U3 和两个新 INC，每份文件的 3700 个键值在两种解析器间完全一致。

## U3 历史逐面对比

以 `(element_id, pressure_face)` 为键，将 [新 INC](validation-u3/wall_U3.inc) 与历史 INC 相配对。

| 指标 | 实测结果 |
| --- | --- |
| 有效记录数 | 历史 3700，新 3700 |
| 面键 | 完整一致，重复、缺失及额外键均为 0 |
| 历史范围（Pa） | −17.2939839428 至 701.071088556 |
| 新文件范围（Pa） | −17.2939839427585 至 701.071088555813 |
| 最大绝对压力差（Pa） | 4.989715307601728e-10 |
| 最大差异的面键 | (36346, P1)，历史 395.731878544 Pa，新 395.731878543501 Pa |
| 相对 L2 误差 | 8.242587469410359e-13，以历史向量 L2 范数为分母 |
| 不一致面数量 | 双精度直接比较 3700；绝对差大于 1e-8 Pa 的面为 0 |
| 历史精度核对 | 将新值按历史 `.12g` 格式舍入后，3700 面全部精确匹配历史值；此检查只用于比较 |

## 3.5 m/s 真实运行

1. MATLAB R2018b（9.5.0.944444）执行 `runFluidROM(3.5, outputRoot)`，将实际返回的壁面 CSV 复制到 [fluid-wall-pressure.csv](validation-u3p5/fluid-wall-pressure.csv)。MATLAB 退出码 0。945 个源面通过现有面键、所有者、坐标与单位检查。[MATLAB 日志](validation-u3p5/matlab.log)
2. 在 `validation-u3p5` 中，以两个独立进程启动第 2 步编译的 `bin/fluid_sender.exe` 和 `bin/solid_receiver.exe`，使用现有单窗口 XML 和 U3 验证过的结构面心清单。preCICE 3.5.0 双方均成功初始化和连接，完成 1 个窗口并 finalize，退出码均为 0。实际发送 945 项，接收 3700 项。[发送日志](validation-u3p5/fluid_sender.log) · [接收日志](validation-u3p5/solid_receiver.log)
3. [映射 CSV](validation-u3p5/mapped-pressure-3700.csv) 的 3700 个有限值均与独立按距离查找的最近源面压力完全一致。压力范围为 −24.1567208673749 至 979.275720995498 Pa。
4. MATLAB 调用 `writeMappedInc(csvPath, incPath)` 分别生成 U3 和 [U3p5 INC](validation-u3p5/wall_U3p5.inc)，两次 MATLAB 退出码均为 0。U3p5 INC 保留完整 3700 个面键及 CSV 压力。[U3 写入日志](validation-u3/matlab-inc.log) · [U3p5 写入日志](validation-u3p5/matlab-inc.log)

MATLAB 流体导出、独立 Participant 交换和 MATLAB INC 写入均已通过实测，具备下一阶段接入 MATLAB 自动调用的条件。本阶段验收到 INC 解析与数值一致性。
