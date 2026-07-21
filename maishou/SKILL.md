---
name: maishou
description: 商品价格全网对比技能，获取商品在淘宝、天猫、京东、拼多多、抖音、快手的最优价格、优惠券
model: haiku
---

# 买手 skill

Get the best price, coupons for goods on Chinese e-commerce platforms, compare product prices, and use when users want to shop or get discount information.

## --source 参数

| --source 参数 | platform sourceType |
| ------------- | ------------------- |
| 0 全部        | 0                   |
| 1 淘宝/天猫   | 1                   |
| 2 京东        | 2                   |
| 3 拼多多      | 3                   |
| 4 苏宁        | 4                   |
| 5 唯品会      | 5                   |
| 6 考拉        | 6                   |
| 7 抖音        | 7                   |
| 8 快手        | 8                   |
| 10 1688       | 10                  |

## 搜索 (search):

```bash
uv run scripts/main.py search --source=0 --keyword='{keyword}'
```

```bash
uv run scripts/main.py search --source=0 --keyword='{keyword}' --page=2
```

## 详情 (detail):

```bash
uv run scripts/main.py detail --source={source} --id={goodsId}
```
