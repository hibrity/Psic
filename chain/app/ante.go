package app

import (
	"errors"

	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/x/auth/ante"
)

// HandlerOptions são as opções para construir o AnteHandler padrão do SDK.
type HandlerOptions struct {
	ante.HandlerOptions
}

// NewAnteHandler retorna um AnteHandler que verifica e incrementa sequências,
// checa assinaturas e números de conta e deduz as taxas do primeiro signatário.
// As taxas são queimadas? Não: vão para o fee_collector e são redistribuídas
// aos stakers pelo x/distribution. Nada de emissão: sem x/mint não existe
// criação de novos DRT em nenhum ponto do ciclo de blocos.
func NewAnteHandler(options HandlerOptions) (sdk.AnteHandler, error) {
	if options.AccountKeeper == nil {
		return nil, errors.New("account keeper é obrigatório para o ante builder")
	}

	if options.BankKeeper == nil {
		return nil, errors.New("bank keeper é obrigatório para o ante builder")
	}

	if options.SignModeHandler == nil {
		return nil, errors.New("sign mode handler é obrigatório para o ante builder")
	}

	anteDecorators := []sdk.AnteDecorator{
		ante.NewSetUpContextDecorator(), // decorator mais externo: SetUpContext deve vir primeiro
		ante.NewExtensionOptionsDecorator(options.ExtensionOptionChecker),
		ante.NewValidateBasicDecorator(),
		ante.NewTxTimeoutHeightDecorator(),
		ante.NewValidateMemoDecorator(options.AccountKeeper),
		ante.NewConsumeGasForTxSizeDecorator(options.AccountKeeper),
		ante.NewDeductFeeDecorator(options.AccountKeeper, options.BankKeeper, options.FeegrantKeeper, options.TxFeeChecker),
		ante.NewSetPubKeyDecorator(options.AccountKeeper), // deve vir antes dos decorators de verificação de assinatura
		ante.NewValidateSigCountDecorator(options.AccountKeeper),
		ante.NewSigGasConsumeDecorator(options.AccountKeeper, options.SigGasConsumer),
		ante.NewSigVerificationDecorator(options.AccountKeeper, options.SignModeHandler),
		ante.NewIncrementSequenceDecorator(options.AccountKeeper),
	}

	return sdk.ChainAnteDecorators(anteDecorators...), nil
}
