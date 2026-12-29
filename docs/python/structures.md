# 结构与周期边界

用 `load` 创建场景。先选边界和扩胞范围，再决定显示哪些原子。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 选择边界

ASE 按 CIF 对称操作展开常规晶胞，保留原晶胞。部分占位只显示主元素。示例来自 COD 1527821，原始来源和文献见 CIF 文件头。

| `boundary` | 显示范围 |
|---|---|
| `cell` | 分数坐标在 `[0, 1)` 内的原子 |
| `closed` | 包含对面、棱和角上的周期镜像 |
| `complete`（默认） | 在 `closed` 基础上按距离和搜索方向补一层配位原子，再补外侧配体连接的氢 |

`scene.counts` 依次给出展开晶胞的原子数、补配位前的显示数和最终显示数。两种显示模型共用这些原子。复杂边界的补全结果可能与 VESTA 的递归搜索不同。

## 一维链与二维片层

ASE 输入可以保留缺失晶格方向的零向量，无需添加真空层。例如直接渲染二维石墨烯，并标出所有具有三条显示键的碳原子。

```python
from ase.build import graphene
from acoord import load, render

sheet = load(graphene(a=2.46), repeat=(3, 3, 1))
print(sheet.cell_rank, sheet.cell[2])  # 2, [0. 0. 0.]
sheet.style(element="C", coordination=3, color="#347A91")
render(sheet, "graphene.png", normal=(0, 0, 1), size=(900, 720))
```

- `scene.cell_rank` 按实际提供的独立晶格矢量计数。每个周期方向都需要对应的非零矢量。重复、折回、自动补键、手动镜像和轨迹展开只沿周期方向进行，保留片层的起伏和链的横向位移。
- 默认 `top` 让第一条有效矢量水平，平视整张片层。一维链横向显示，`end` 沿链观察。晶胞只画一条线或一个平行四边形，坐标轴保留原来的 a、b、c 名称和颜色，仅绘制存在的方向。
- `direction` 和 `up` 在缺失轴上的分量必须为零。二维结构可用缺失轴对应的 `normal` 表示垂直观察，正向依次按 b×c、c×a、a×b 确定，负号反向。一维结构没有唯一的晶面法向。
- `frac` 只接受实际存在的晶格方向。用 `cart` 选择开放方向上的位置。低维结构的 `--list-atoms` 输出笛卡尔坐标（Å）。

## 分子与原子来源

```python
from ase.build import molecule
from acoord import load, render

water = load(molecule("H2O"))
render(water, "water.png", view="end", size=(640, 480), ss=2)
```

无晶胞的 XYZ、ExtXYZ 和全非周期 ASE Atoms 直接使用笛卡尔坐标。分子默认关闭晶胞和坐标轴，`axes=True` 显示 xyz 方向。top、side、end 分别对应 xy、xz、yz 平面。有真空盒时保留晶胞，可用 `cell=True` 显示。非周期方向不能扩胞或增加非零镜像。单图沿用 ASE 默认的最后一帧。

| 字段 | 含义 |
|---|---|
| `scene.source_ids` | 输入 ASE 的 `id` 或 `ids` 数组，可用 `id_key` 指定其他唯一整数或字符串数组。缺省时回退到从 0 开始的行号 |
| `scene.source_positions` | 扩胞、折回、格点原点平移和轨迹展开前的输入坐标，单位 Å |
| `scene.repeat_offsets` | 扩胞产生的复制偏移，按输入晶格计 |
| `scene.site_ids`、`scene.images` | 当前扩展晶胞中的位点和镜像平移 |
| `scene.positions` | 实际绘制坐标，单位 Å |

这些数组按当前显示顺序对齐。用 `scene.select(source_id=12)` 选择同一来源的所有副本。显示序号与 site 均不保证跨帧稳定。缺少来源记录的旧快照仍可读取，其来源字段为 `None`。

## 独立控制周期镜像

从 0.2.2 起，`scene.images[i]` 是显示原子 i 的晶格平移，原始位点对应 (0, 0, 0)。例如下面的 YVO₄ 示例只隐藏左侧的一个氧镜像，并在右侧手动增加一个镜像。

```python
from acoord import load, render

scene = load("examples/1527821.cif")
scene.add_image(site=15, image=(2, 0, 0))
scene.style(site=15, image=(-1, 0, 0), visible=False)
scene.style(site=15, image=(2, 0, 0), color="#ef553b", scale=1.2)
print(scene.select(site=15, image=(0, 0, 0)))
scene.save("images.json")
render(scene, "images.png")
```

命令行的 `--list-atoms` 最后三列显示平移量。可多次指定 `--add-image SITE A B C`，这些操作会先于所有 `--set` 执行。

```bash
acoord examples/1527821.cif --add-image 15 2 0 0 --list-atoms \
  --set '{"site":15,"image":[-1,0,0],"visible":false}' \
  --set '{"site":15,"image":[2,0,0],"color":"#ef553b","scale":1.2}' -o images.png
```

- 新位置为该位点的零镜像位置加上 `image @ scene.cell`。使用 `repeat` 后按扩展后的晶胞和位点编号解释。开放格点轴不允许非零平移。旧场景若未记录周期性，按三轴周期处理。
- `add_image` 只追加缺失的显示原子，已有镜像不重复创建。按实际距离连接已显示的邻居，不递归扩展，不修改晶胞、源文件或等值面。隐藏镜像时同时隐藏相连的键。
- `select` 对不存在的平移返回空数组，`style` 未选中原子时会报错。样式在调用时确定目标，建议先添加镜像再设置样式。重新显示已有镜像请用 `visible=True`。


```python
from acoord import load, render

scene = load("structure.cif")
scene.configure(view="top", rotate=(25, -20, 10), style="spacefill")
print(scene.select(site=0))
scene.style(site=0, style="ball-stick", color="#3485be", scale=1.2)
scene.style(index=0, radius=0.6)
# 含氧结构可进一步选择上半晶胞的氧
# scene.style(element="O", frac={"c": [0.5, 1]}, color="#ce8195")
scene.save("figure.json")
render("figure.json", "replay.png")
render(scene, "variant.png", rotate=(0, 45, 30), save_scene="variant.json")
```

## 自定义成键与手动增删

显示键按元素对的距离上限或共价半径之和的 1.15 倍判定。混合体系会抑制金属之间的连线。特殊配位环境请核对实际距离。

```python
from acoord import load

rules = {("Cu", "N"): {"max_distance": 2.4}, ("H", "H"): {"enabled": False}}
scene = load("examples/cumof.cif", bond_rules=rules)
scene.bond_rule("Cu", "N", min_distance=1.5, max_distance=2.3)
n = (51, (0, -1, 0))
scene.remove_bond(43, n)
scene.add_bond(43, n, dashed=True)
```

- 每对元素的规则不分顺序。自动键满足 `min_distance < d <= max_distance`，单位 Å，下限默认 0。`enabled=False` 禁用该对元素的自动键。规则独立于球半径与配色。
- `load(..., bond_rules=...)` 在周期补全前应用规则。轨迹也可传入相同参数，逐帧计算。`scene.bond_rule(...)` 只重算当前显示实例之间的键，对今后 `add_image` 的镜像也生效，已有原子和显示序号保持不变。
- 手动键使用和测量相同的端点写法。缺少镜像时先用 `add_image`。重复添加同一对端点可切换实线与虚线，移除后保持排除。手动增删优先于自动规则，连同元素对规则一起写入场景 JSON。
