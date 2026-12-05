$root = 'D:\TraeCN\Garth\Game\AGENT\RL'
$arms = [ordered]@{
  base    = 'RULES/runs/v_b101_fy50hp_m2.js'
  chain15 = 'RULES/runs/v_b107_chain15.js'
  panic50 = 'RULES/runs/v_b107_panic50.js'
  m50     = 'RULES/runs/v_b107_m50.js'
}
New-Item -ItemType Directory -Force -Path "$root\logs" | Out-Null
$procs = @()
foreach ($k in $arms.Keys) {
  $env:RL_AGENT_SRC = $arms[$k]
  $env:RL_SRC = 'test_thunder.html'
  $env:RL_SEED = '1'
  $env:EVAL_N = '300'
  $env:RL_SKIP_RANDOM = '1'
  $env:RL_STALL = '60000'
  $procs += Start-Process -FilePath 'node' -ArgumentList 'train_q.js','0' `
    -WorkingDirectory $root `
    -RedirectStandardOutput "$root\logs\big107_$k.log" `
    -RedirectStandardError "$root\logs\big107_$k.err" `
    -NoNewWindow -PassThru
  Write-Host "started $k pid=$($procs[-1].Id)"
}
$procs | Wait-Process
Write-Host "ALL DONE $(Get-Date -Format 'HH:mm:ss')"
