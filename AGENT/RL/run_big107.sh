#!/bin/bash
# big107: 3 single-diff arms vs verified base (fy50hp_m2 74.0)
# 口径: v2 雷雨页 (test_thunder.html, 新冻结语义)
# 臂: base(锚), chain15(chain n系数 0.1->0.15), panic50(panic td 80->50), m50(M fbk 80->50)

set -e
ROOT=/scratch/songsifan/rlbig107
mkdir -p $ROOT
cd $ROOT

# 同步 agent 快照
cp -r $HOME/AGENT . 2>/dev/null || true
# 快照已随 AGENT 同步，确认
ls AGENT/RULES/runs/v_b107_*.js AGENT/RULES/runs/v_b101_fy50hp_m2.js

# 4 臂 × 300 局，统一 seed=1 (固定随机流)，EVAL_N=300，不加随机基线省时间
export RL_SRC=test_thunder.html
export RL_SEED=1
export EVAL_N=300
export RL_SKIP_RANDOM=1
export RL_STALL=60000

{
echo "===== base ====="
cd $ROOT/AGENT/RL
export RL_AGENT_SRC=RULES/runs/v_b101_fy50hp_m2.js
node train_q.js 0 2>&1 | tee -a $ROOT/big107.log

echo "===== chain15 ====="
export RL_AGENT_SRC=RULES/runs/v_b107_chain15.js
node train_q.js 0 2>&1 | tee -a $ROOT/big107.log

echo "===== panic50 ====="
export RL_AGENT_SRC=RULES/runs/v_b107_panic50.js
node train_q.js 0 2>&1 | tee -a $ROOT/big107.log

echo "===== m50 ====="
export RL_AGENT_SRC=RULES/runs/v_b107_m50.js
node train_q.js 0 2>&1 | tee -a $ROOT/big107.log
} 2>&1 | tee -a $ROOT/big107.log

echo "===== DONE $(date) =====" | tee -a $ROOT/big107.log
