# 流固耦合 ROM 的原生 VTK 客户端

客户端从本机 ROM API 读取同一个工况的流体与结构结果。需要已有的 Python 3.10+、NumPy 和 VTK Python 包，已用 Python 3.13、NumPy 2.2.1 和 VTK 9.4.2 验证。不需要编译项目根目录的两个 VTK Demo。

先运行 [Start-ROM.cmd](../Start-ROM.cmd) 启动服务，然后在项目根目录运行：

```powershell
python -B browser-rom/vtk-client/rom_vtk.py --velocity 1.5 --reference-pressure 10
```

在此机可把示例中的 `python` 替换为 `& 'D:/Python3_13_1/python.exe'`。省略工况参数时使用 1.5 m/s 和 10 MPa。用 `--server http://127.0.0.1:8766` 可指定服务地址。

### 查看同一个工况

将浏览器计算完成后显示的工况 ID 复制到 `--job`。以下命令使用已有工况，直接核验结果并导出 VTK 文件。`--output` 指向尚未创建的目录，三份文件成功写入后才会发布该目录。

```powershell
$job = '替换为工况 ID'
python -B browser-rom/vtk-client/rom_vtk.py --job $job --validate-only --output "build/rom-vtk-$job"
```

只检查数量、字段和极值时保留 `--validate-only`。打开原生窗口时去掉 `--validate-only` 与 `--output`。需要导出并打开窗口时使用 `--output` 加 `--show`。

### 原生窗口

- 左侧显示每个流体单元的相对压力，单位 Pa。显示时把流体几何从 m 换算成 mm，与另外两栏的几何使用同一尺度。
- 中间按 `1` 显示每个结构单元内积分点 Von Mises 的最大值，单位 MPa。按 `2` 切换节点位移模量，单位 mm。可用 `--deformation-scale 100` 放大变形，默认 1 倍，色标仍用实际位移值。
- 右侧每个点使用真实积分点的参考坐标。按 `[` 或 `]` 循环查看 Von Mises、六个应力分量（MPa）和六个应变分量（无量纲）。剪切分量采用张量约定。
- 三栏共用相机。支持 VTK 鼠标旋转、平移和缩放，按 `R` 恢复初始视角。色标使用完整数据集的字段范围。位移模量和两种 Von Mises 色标从零开始，应力和应变使用相对零点对称的色标。

### 导出文件

| 文件 | 坐标单位 | VTK 数据 |
| --- | --- | --- |
| `fluid.vtu` | m | 流体体网格；CellData `pressure_Pa` |
| `solid.vtu` | mm | 参考结构体网格；PointData `displacement_mm` 和 `displacement_magnitude_mm`；CellData `element_max_von_mises_MPa` |
| `integration-points.vtp` | mm | 积分点坐标和顶点单元；PointData `element_id`、`integration_point_id`、六个应力分量、六个应变分量和 `von_mises_MPa` |

体网格保留原 `node_id` 和 `element_id`。原始 C3D6 含折叠楔形，导出保留它的连通顺序和重复节点。原生视图在提取结构表面时折叠这些面，随后按所属单元着色。每个文件的 FieldData 记录工况 ID、模型 ID、坐标单位、速度和工作基准压力。

核验会检查几何 SHA-256、CSV 表头和行数、单位、空缺或重复的求解器编号、以及每个结果文件所属工况。数据绑定依靠原编号；积分点使用单元号与积分点号组成的键。测试命令为 `python -B -m unittest discover -s browser-rom/vtk-client -v`。这些检查和离屏渲染覆盖的是现有 ROM 结果的接入与显示。工程精度仍以模型与全阶计算的对照为准，桌面 GUI 人工交互尚未验收。
