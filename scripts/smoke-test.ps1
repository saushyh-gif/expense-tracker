# Smoke test for your deployed Apps Script API.
# Run from the repo folder:  powershell -ExecutionPolicy Bypass -File scripts\smoke-test.ps1
# It asks for the web app URL and your secret. Nothing is saved to disk.

$ErrorActionPreference = 'Stop'
$url = Read-Host 'Paste your web app URL (ends with /exec)'
$secure = Read-Host 'Paste your API secret' -AsSecureString
$secret = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))

function Invoke-Api($body) {
  $json = $body | ConvertTo-Json -Compress -Depth 5
  # text/plain, like the web app. Apps Script answers with a redirect that PowerShell follows.
  return Invoke-RestMethod -Uri $url -Method Post -Body $json -ContentType 'text/plain'
}

Write-Host '1. Wrong secret must be rejected...'
$r = Invoke-Api @{ secret = 'wrong'; action = 'ping' }
if ($r.ok -ne $false -or $r.error -ne 'unauthorised') { throw "Expected unauthorised, got: $($r | ConvertTo-Json -Compress)" }
Write-Host '   OK' -ForegroundColor Green

Write-Host '2. Ping with your secret...'
$r = Invoke-Api @{ secret = $secret; action = 'ping' }
if (-not $r.ok) { throw "Ping failed: $($r | ConvertTo-Json -Compress)" }
Write-Host "   OK, server time $($r.time)" -ForegroundColor Green

Write-Host '3. Read your data...'
$r = Invoke-Api @{ secret = $secret; action = 'bootstrap' }
if (-not $r.ok) { throw "Bootstrap failed: $($r | ConvertTo-Json -Compress)" }
Write-Host "   OK, $($r.transactions.Count) transactions, $($r.categories.Count) categories, last email check $($r.config.last_ingest_at)" -ForegroundColor Green

Write-Host '4. Version 2 data (accounts, budgets, split links)...'
if ($null -eq $r.accounts -or $null -eq $r.splitLinks -or $null -eq $r.budgets) { throw 'The API answered without v2 data. Run clasp push and publish a new deployment version.' }
Write-Host "   OK, $($r.accounts.Count) accounts and wallets, $($r.budgets.Count) budget rows, $($r.splitLinks.Count) split links" -ForegroundColor Green

Write-Host 'All good. Your API is live.' -ForegroundColor Green
