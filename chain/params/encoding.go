// Package params expõe a configuração de encoding da chain Transfea
// para clientes e integrações.
package params

import (
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/codec/types"
)

// EncodingConfig especifica os tipos concretos de encoding da aplicação.
// Fornecido para compatibilidade entre as implementações protobuf e amino.
type EncodingConfig struct {
	InterfaceRegistry types.InterfaceRegistry
	Codec             codec.Codec
	TxConfig          client.TxConfig
	Amino             *codec.LegacyAmino
}
