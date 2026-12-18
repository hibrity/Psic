#!/usr/bin/env bash
# status.sh — altura, validadores e supply total da Transfea.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

H="$(get_height || echo 0)"
echo "════════ Transfea Network (chain-id $CHAIN_ID) ════════"
echo "Altura:            $H"

echo "Validadores ativos:"
texec query staking validators --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
vals=d.get('validators',[])
for v in sorted(vals, key=lambda x: -int(x.get('tokens','0'))):
    j='(jail)' if v.get('jailed') else ''
    desc=v.get('description',{}).get('moniker','?')
    tokens=int(v.get('tokens','0'))/1_000_000
    print(f'  • {desc}: {tokens:,.0f} TRF em stake {j}'.replace(',','.'))
print(f'  Total de validadores: {len(vals)}')
"

echo "Supply:"
texec query bank total --output json 2>/dev/null | python3 -c "
import json,sys
d=json.load(sys.stdin)
trf=0
for c in d.get('supply',[]):
    if c['denom']=='utrf':
        trf=int(c['amount'])
print(f'  utrf: {trf}')
print(f'  TRF : {trf/1_000_000:,.6f}'.replace(',','.'))
"
echo "════════════════════════════════════════════════════════"
