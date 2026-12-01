# CSV 数据约定

这些文件是用于 VTK 效果展示的**合成稳态数据**，不是 CFD、结构数值求解或实测结果。生成器只用 Python 标准库；显示程序直接读取 CSV 中的实际坐标和三角形连接，不重新生成管形或场值。

数据为一根带两个光滑 90° 弯头的空心圆管。世界 Y 轴向上，末段相对 X 方向向 Z 偏转 20°。三段直线长 3、2.2、3 m，两个弯曲半径均为 1 m；中心线总长约 11.341592654 m。内外半径为 0.22 / 0.26 m。

CSV 为 UTF-8、逗号分隔、首行为字段名、小数点为 `.`。没有缺失值或重复的 360° 环点。坐标保留 9 位小数，单位和工况在 metadata 中明确标识。

| 文件 | 字段 | 说明 |
| --- | --- | --- |
| `metadata.csv` | `pipe_id,case_id,source,regime` | 单行：`P-CSV-01,CASE-DEMO-01,synthetic,steady` |
| 同上 | `length_unit,pressure_unit,stress_unit` | `m,kPa,MPa` |
| 同上 | `inner_radius_m,outer_radius_m,stations,ring_samples` | `0.22,0.26,121,48` |
| `centerline.csv` | `station_id,s_m,x_m,y_m,z_m` | 121 个截面中心；`s_m` 为从入口起严格递增的中心线解析弧长，单位 m |
| `inner_points.csv` | `point_id,station_id,theta_deg,x_m,y_m,z_m,pressure_kPa` | 5808 个内壁点；压力单位 kPa |
| `outer_points.csv` | `point_id,station_id,theta_deg,x_m,y_m,z_m,stress_MPa` | 5808 个外壁点；应力单位 MPa |
| `triangles.csv` | `region,cell_id,p0,p1,p2` | 23040 个三角形；`region` 为 `inner` / `outer`，点 ID 只引用对应区域的点文件 |

所有 ID 从 0 开始。每个截面含 48 个环点，`point_id = station_id × 48 + ring_id`，环点角度为 0、7.5、15、…、352.5°，最后一个环点连接回 0°。`cell_id` 在每个 region 内独立从 0 连续编号，共 11520 个。入口、出口保持开口；三角形仅构成内外侧壁，没有端盖或壁厚连接面。

环点使用连续平行传输标架避免弯头处突变；入口 `theta_deg=0` 指向 +Z，90° 指向 -Y，沿程保持连续。外壁三角形法线朝管外，内壁法线朝管腔。内压从入口 460 kPa 稳定下降至出口 160 kPa，弯头有小幅圆周变化；外应力随轴向与圆周变化，并在两处弯头附近形成热点。这些只是明确编造的颜色分布，不满足或宣称满足任何物理方程。

弯头中心位于 `s_m≈3.7854` 和 `7.5562`，最近的 `station_id` 为 40、80。生成器默认写入同目录的 `data/`，检测到已有同名 CSV 会拒绝覆盖；明确传入 `--force` 才可替换这五份文件。可用 `--output` 另选空目录，不影响其他数据文件。
