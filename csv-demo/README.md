# CSV 管道云图演示

需要 C++ 版本时见 [cpp/README.md](cpp/README.md)：独立 C++17 / VTK 工程，直接读取同一套数据，运行不依赖 Python。

双击 **`Start-CSV-VTK.cmd`** 打开一个 VTK 窗口。点击左上页签，或按 **1 / 2**，切换两种展示；相机视角保留，右侧色值指示随模式更新。

| 模式 | 三维展示 | 字段、单位 | 本组数据范围 |
| --- | --- | --- | --- |
| 1 · 管外应力 | 完整外壁、弯头应力热点 | `stress_MPa`，MPa | 42.01–208.51 |
| 2 · 管内压强 | 去掉朝前的约 1/3 管壁，露出内壁压强云图 | `pressure_kPa`，kPa | 160–460 |

蓝色代表低值，红色代表高值；色标刻度和下方极值均取自实际 CSV。灰色端口/切口只是壁厚示意，不对应结果值。内壁 CSV 保存完整圆周，剖开仅是显示方式。

鼠标左键旋转、中键平移、右键或滚轮缩放；`R` 恢复视图，`S` 将当前画面保存到 `screenshots/`，`Q` / `Esc` 退出。

## 数据与后端对接

`data/` 中包含实际三维坐标、三角形连接和节点结果，查看器直接读取这些值。管形是一根带两个弯头的空心圆管，总长约 11.34 m，内外半径 0.22 / 0.26 m。

| 文件 | 内容 |
| --- | --- |
| `metadata.csv` | 管道、工况、单位、半径和采样数量 |
| `centerline.csv` | 121 个截面中心及沿程距离 |
| `inner_points.csv` | 5808 个内壁顶点及压强，kPa |
| `outer_points.csv` | 5808 个外壁顶点及应力，MPa |
| `triangles.csv` | 每壁 11520 个三角形，按 `region` 区分内外壁 |

完整字段、编号和连接关系见 [SCHEMA.md](SCHEMA.md)。这是一套可讨论的接口样例，当前查看器针对等径、规则环采样的单管；后端如果输出任意有限元网格，应另约网格类型和节点/单元结果的关联方式。

数据为**编造的单工况稳态表面场**。管内压强位于内壁表面，没有流体体网格；外壁应力是用于着色的标量示例，尚未约定等效应力或其他应力分量。没有真实 CFD 或结构计算，也没有瞬态时间步。

## 命令行运行

本机已安装 Python 3.13 / VTK 9.4.2；此入口不下载或安装依赖，也不需要编译原有两个 C++ Demo。换电脑运行时，需要可用的 Python 和 VTK Python 包。

```powershell
cd E:/Source/PipeNetworkDemos/csv-demo
python viewer.py
python viewer.py --view pressure
python viewer.py --data ./data --validate-only
```

重新生成样例数据时执行：

```powershell
python generate_data.py --output ./another-data
# 只有明确要覆盖当前五份样例 CSV 时使用：
python generate_data.py --force
```

生成器只使用 Python 标准库；默认不覆盖已有 CSV。目录中不包含 SDK、构建缓存或可执行文件。原有 C++ 文件与根 CMake 保持不变。
