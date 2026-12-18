package app

import (
	"encoding/json"
)

// GenesisState da blockchain: mapa de JSON bruto indexado pelo nome do módulo.
// O identificador determina a qual módulo cada parte do gênese pertence,
// para roteamento correto durante o InitChain.
type GenesisState map[string]json.RawMessage
