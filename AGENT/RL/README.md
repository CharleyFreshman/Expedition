# RL · Q 表与 PPO 训练

本目录只放强化学习：训练脚本、策略产物、逐局数据与训练记录。规则战术层、数据桥、入口页在上级 [`AGENT/`](../README.md)。

## 策略演进（按时间顺序）

三条线：规则层、Q 表、PPO。**规则层是 100 局 `RL_SEED=1`，Q 表/PPO 是独立贪心评估，口径不同，只比趋势不比绝对值**。

| 阶段 | 线 | 版本 | 均清波 | 说明 |
| --- | --- | --- | --- | --- |
| — | 规则 | 规则层见 [`AGENT/README.md`](../README.md) 的调参记录 | — | 基线 |
| 11-15 | Q | 隐性规则（本地/Vanda） | 1.8~2.0 | 150 万步 |
| 11-15 | Q | Boss 状态 + 热启动 | 2.2 | 700 万步 |
| 11-16 | Q | 状态精简（30 万→3 万态） | 2.4 | 1200 万步，6.7MB |
| 11-16 | Q | 奖励事件化 | 3.0 | 1800 万步，过3波 35% |
| 11-16 | Q | 材料/落空权重 + 补给动作 | 2.8 | 4600 万步，**判负收束** |
| 11-17 | PPO | 行为克隆/BC 20 万步 | 2.0 | 96 维连续观测 |
| 11-17 | PPO | 行为克隆 61 万步 | 5.5 | 过3波 80%，教师 24.6 波 |
| 11-19/20 | PPO | 旧表 BC 150 轮（教师 v_1119n_nd，新表 67.5）→ PPO 2400 轮 · **结项** | 旧表 **8.5±0.9** / 新表 **7.8±0.8** | 100 局 seed1 cap4 万定版：中位均 8，过3/6 旧 97/58%、新 93/55%；目标旧表 ≥9 差 0.5（0.5σ 内），教师同表 56.8/67.5 差一个量级 |

结论：规则层靠人工先验到 59.7（同种子 100 局、中位 99，步数预算修复后不再截断）；Q 表在离散状态上封顶 2.8；PPO 走完 BC 4.7 → 微调 2400 轮 → 结项 8.5（旧表）/7.8（新表），训练内评估 5.4~11.0 震荡、2000 轮后走平——观测装不下教师的问题未解。**Q 表与 PPO 均停止投入**，规则层继续。

规则层此后已迭代到 11-21：锚从 v_1119n_nd（67.5±4.64）换到 v_1119n_tb30（72.7±4.44，仅普通波施法节流、Boss 波全速），并补齐近身脱困链路。PPO 的教师快照仍是 v_1119n_nd，若以后重启训练须用 tb30 重跑 BC，否则教师与最新规则层差 5 波以上。


## PPO 架构（Q 表之后的新线）

Q 表在离散状态上封顶 2.8 波，规则层 24~45 波，差距来自观测丢信息。PPO 线改用连续观测 + 策略梯度：

| 文件 | 作用 |
|---|---|
| `net.js` | 96→128→128 双头 MLP + 价值头，手写前向/反向/Adam，零依赖 |
| `env.js` | worker 线程：加载真实游戏，96 维观测、11 移动 + 25 施法动作 |
| `train_ppo.js` | N 个 worker 采样，主线程 GAE + PPO 更新，教师交叉熵退火 |
| `rlppo.pbs` | PBS 作业：`STAGE=bc` 行为克隆 / `STAGE=ppo` 微调 |

```bash
# 行为克隆（教师 = rl_agent.js 完整规则层，λ=1）
N_ENV=8 ROLLOUT=512 TEACH=1 ANNEAL=99999 ENT=0 LR=5e-4 node AGENT/RL/train_ppo.js 150
# PPO 微调（续训）
LOAD=rl_ppo_policy.js TEACH=0.3 ANNEAL=300 ENT=0.005 LR=3e-4 node AGENT/RL/train_ppo.js 4000
```

- 观测：玩家状态、材料、冷却、最近 4 敌、最近 4 弹、Boss、最近水晶/治疗源、波次与撤离窗
- 教师：`__rlAgent.ruleAct()`，与 `decide()` 同步维护 `planPath`，黑屏期走预计算路径；不修这一条教师只有 3 波
- 本地实测（8 env）：20 万步 BC 到 2 波；61 万步到 **5.5 波**（中位 5，过 3 波 80%，过 6 波 30%）
- 速度：短局 3000 步/秒，学到 5 波后局长上万步、降到 200~30 步/秒——**长局采样是当前瓶颈，不是梯度计算**
- 页面 `?policy=ppo` 推理带规则层同款面板：点击暂停、倍速 ×1~×8、前 100 局均分/均波历史平均、终局自动重开（`rl_ppo.js`）。推理依赖 `rl_ppo_policy.js`（`train_ppo.js` 产出）：文件缺失时 PPO 面板整块不启动，控制台告警——看起来像"面板和倍速消失"。
- 教师与关卡可换：`RL_AGENT_SRC=runs/v_xxx.js`（教师快照，相对 `AGENT/RL/`）、`RL_SRC=test_thunder_legacy.html`（关卡，旧表）；`rlppo.pbs` 用 `qsub -v STAGE=bc,RL_SRC=...,RL_AGENT_SRC=...,ROUNDS=150` 传参，两阶段共用 `/scratch/.../ppo` 产物
- 断点续训：`LOAD=xxx.json`，维度不一致会直接报错

## 训练记录（Q 表时期）

峰值只是运气，看中位与过 3 波率。13:27 之后默认策略切到规则层，旧 Q 表用 `RL_Q=1` 复现。

| 版本                  | 贪心均波      | 均分      | 最高清波   | 回合            | 决策          |
| ------------------- | --------- | ------- | ------ | ------------- | ----------- |
| 权重改版2 / 惩罚加重        | 1.6 / 1.4 | 39 / 31 | 2      | \~1000        | 120万        |
| 隐规则（本地/Vanda）       | 1.8 / 2.0 | 79 / 85 | 5/8    | \~1200        | 120\~150万   |
| Boss状态+热启动          | 2.2       | 103.5   | 5      | 5361          | 700万        |
| 多目标+边界屏蔽 → 状态精简     | 1.9\~2.0  | 60\~64  | 5\~8   | 3000\~12000   | 300\~1100万  |
| 供给去方位               | 2.4       | 67.8    | 8      | 12232         | 1200万       |
| 奖励事件化               | 3.0       | 80.1    | 8      | 18122         | 1800万       |
| 溢出修复+补给 → 小怪两档      | 2.7\~2.8  | 75\~76  | 8      | 28000\~38000  | 2800\~3800万 |
| 走位修复+材料/落空权重        | 2.7\~2.8  | 76\~84  | 8      | 43000\~46000  | 4300\~4600万 |
| 11-16 13:18 / 13:27 | 2.3 / 2.6 | 78 / 86 | 5 / 11 | 53000 / 60000 | 5300/6100万  |

Q 表瓶颈一直在第 3 波 Boss；规则层直接补上元素选择、脱战拾取与 Boss 阶段预留，过 9 波率从 0 提到 37%+。

## Q 表（可选对照）

`RL_Q=1`（或 `?rl_q=1`）才启用双头 Q-learning，默认不参与决策。

- 状态：血量 3 档、目标血量 2 档、材料 3 档、距离 4 档 + 方位、聚集度、近弹、Boss 类型/阶段、水晶/治疗源距离
- 奖励：伤害 +4（Boss +8）、击杀 +16、过波 +200（Boss +400）、材料 +16/-8、多目标 +16、落空 -16、掉血 -2、回血 +2、死亡 -2400、撤离 +50、时间 -2/秒（权重见 [rl\_bridge.js](rl_bridge.js) `B.rewardWeights`）
- 学习：DECIDE=6 帧，NSTEP=3，GAMMA=0.95；α 0.15→0.05，ε 0.6·exp(-run/120000)

## 模仿学习实验（已结项）

方案：规则层当教师采轨迹做行为克隆热启动（`RL_TEACH=1 RL_TEACH_N=200 node train_q.js 1 rl_policy_seed.js` → `RL_Q=1 RL_WARM=1 RL_IN=rl_policy_seed.js node train_q.js 5000000`）。**判负收尾：瓶颈在克隆保真度**。

| 策略         | 过3/6/9    | 说明                    |
| ---------- | --------- | --------------------- |
| 教师（规则层）    | 97/81/51% | 基线                    |
| 克隆·3 局种子   | 98/65/30% | 覆盖 1161 态，未覆盖回退规则     |
| 克隆·200 局种子 | 58/23/13% | 覆盖 10448 态，跨局聚合越多混叠越重 |

函数逼近最后尝试（`RL_NN=1`：40 维特征 → 64×64 MLP 双头，1 步 TD）也判负：从零 400k 步 1.9 波无上升趋势，BC 克隆 0% 过 3——特征丢了躲弹微操信息，纯 1 步 TD 在稀疏延迟奖励下学不动。RL 线收束：规则层最优，开关与管线留档可复现。

## 评估与训练

### 评估口径

- 两套 Boss 表：`node make_thunder.js --legacy`（旧表）/ `node make_thunder.js`（新表，跟 index\_v1.2 走）。`test_thunder.html` 由 make\_thunder 生成，换口径必须重新生成，**不同口径不能互比**；测试不受历史存档影响。
- 协议：`EVAL_N=100 RL_SKIP_RANDOM=1 node train_q.js 0`，贪心（ε=0）；`RL_SEED=1` 固定种子隔离变量，只看表内相对差。100 局均值 CI 约 ±6 波，相邻版本 1~3 波差异当噪声；定稿用 300 局。总步数预算 = `RL_EVAL_CAP`×`EVAL_N`（默认 60000/局，99 波长局单局 4~5 万步；此前默认 15000 导致 50 局只完成 21 局、均值虚高不可比）。
- 三项目标：过3 ≥90% / 过6 ≥60% / 过9 ≥30%，均看中位而非峰值。
| 文件 | 作用 |
| --- | --- |
| `rl_policy.js` / `rl_policy_seed.js` | Q 模式产物 / 模仿学习教师种子（留档可复现） |
| `rl_td.js` | Q 表 / NN 双头训练内核（keyOf/castSet/moveSet/feat/TD 更新），`RL_Q`/`RL_NN`/`RL_TEACH` 时先于 `rl_agent.js` 加载 |
| `rl_ppo.js` / `rl_ppo_policy.js` | PPO 页面推理 / 权重（`?policy=ppo`） |
| `train_q.js` | Q 表与规则层无头训练/评估 |
| `train_ppo.js` | PPO 训练（多 worker 采样 + 主线程更新） |
| `env.js` / `net.js` | PPO 环境 worker / 手写 MLP + PPO |
| `rlppo.pbs` | HPC 作业脚本 |
| `runs/` | 逐局原始数据与策略快照 |

### 训练命令
```bash
cd AGENT/RL
EVAL_N=100 RL_SKIP_RANDOM=1 node train_q.js 0       # 评估规则层
RL_Q=1 EVAL_N=100 node train_q.js 0                 # 评估旧 Q 表
RL_Q=1 node train_q.js 3000000                      # 训练 Q 表
RL_Q=1 RL_WARM=1 node train_q.js 5000000 rl_policy.js   # 原地续训
LOAD=rl_ppo_policy.js EVAL_N=100 node train_ppo.js 0     # PPO 只评估（seed1、cap4 万；RL_SRC 换表），结项日志 eval_final_new/leg.log
```

- `node train_q.js N` 默认跑规则层，N 步后评估；训练 Q 必须加 `RL_Q=1`
- 输出均值 ±95% CI、清波分布、中位、过 3/6/9 波率与行为计数；逐局数据写 `runs/<时间>_*.jsonl`，`RL_TAG=名字` 加后缀便于 A/B，`RL_AGENT_SRC=runs/v_xxx.js` 读变体对照，`RL_SRC=../index_v1.2.html` 换源关卡；已定稿开关（`RL_RES`/`RL_ENHD`/`RL_WSUP`/`RL_EARTHR`/`RL_WWOOD`/`RL_WCHEV`/`RL_EV`/`RL_ENHS`/`RL_FZ`/`RL_SP2`/`RL_SMOB`/`RL_SMOBH`/`RL_SMOBN` 等）已从 rl_agent.js 与 train_q.js 删除（规则层参数全部写死），旧作业里的 env 对历史快照仍有效
- 本机约 5 千决策/秒（长局多时更低）；`EVAL_N=100` 约 3\~5 分钟

## HPC（Vanda）

```bash
ssh songsifan@vanda.nus.edu.sg
cd ~/soft && curl -sO https://nodejs.org/dist/v20.18.0/node-v20.18.0-linux-x64.tar.xz && tar xf node-v20.18.0-linux-x64.tar.xz
# 上传：tar -czf pkg.tgz test_thunder.html ppo  → scp 到 ~/ → tar xzf 到 ~/game
cd ~/game && qsub AGENT/RL/rlppo.pbs
```

- `rlppo.pbs`：`-P personal-songsifan`、`-q auto_free`、`select=1:ncpus=24:mem=48gb`、6 小时墙钟；`STAGE=bc` 克隆 / `STAGE=ppo` 微调
- 产物写 `/scratch/songsifan/ppo`，每 `SAVE_EVERY=200` 轮落盘，结束拷回 `~/game/AGENT/RL/rl_ppo_policy.js`
- 旧 Q 表单核作业参考：1.5M 决策约 18.5 分钟（1.4k 决策/秒），PPO 必须多核
- 用量：6 小时 × 24 核 = **144 核时**
